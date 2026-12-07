#!/usr/bin/env python3
"""Collect only gateway health. Default stdout; explicit --send requires a dedicated secret."""
import argparse
import hashlib
import hmac
import json
import os
import pathlib
import time
import shutil
import sqlite3
import subprocess
import urllib.request
def collect_hermes():
    p = pathlib.Path.home() / '.hermes/gateway_state.json'
    now = int(time.time() * 1000)
    state = 'unknown'
    try:
        data = json.loads(p.read_text())
        pid = int(data.get('pid', 0))
        fresh = abs(now - int(p.stat().st_mtime * 1000)) <= 120000
        if fresh and data.get('gateway_state') == 'running' and pid > 1:
            os.kill(pid, 0)
            state = 'gateway_running'
        elif fresh and data.get('gateway_state') == 'stopped':
            state = 'gateway_stopped'
    except (OSError, ValueError, TypeError):
        pass
    return dict(agent='hermes', observedAt=now, state=state)
def collect_center():
    state, counts, workers = 'unknown', None, None
    try:
        timer = subprocess.run(['systemctl','--user','is-active','haress-center-worker.timer'], capture_output=True, timeout=5)
        db = pathlib.Path.home() / 'haress-command-center' / 'jobs.sqlite3'
        if timer.returncode != 0 or not db.is_file():
            state = 'queue_unavailable'
        else:
            with sqlite3.connect(db.as_uri()+'?mode=ro', uri=True, timeout=3) as conn:
                conn.execute('PRAGMA query_only=ON')
                rows = conn.execute('SELECT worker, state, COUNT(*) FROM jobs GROUP BY worker,state').fetchall()
            values = dict.fromkeys(['done','failed','queued','running'], 0)
            by_worker = {name: dict.fromkeys(values,0) for name in ('omaar','seragg')}
            for worker, name, count in rows:
                if worker not in by_worker or name not in values or not isinstance(count,int) or not 0 <= count <= 1000000:
                    raise ValueError('Invalid queue state')
                values[name] += count
                by_worker[worker][name] = count
            if any(n>1000000 for n in values.values()): raise ValueError('Invalid totals')
            state, counts, workers = 'queue_ready', values, by_worker
    except (OSError, ValueError, sqlite3.Error, subprocess.TimeoutExpired):
        pass
    return dict(agent='center', observedAt=int(time.time()*1000), state=state, counts=counts, workers=workers)
def collect(agent):
    if agent == 'center':
        return collect_center()
    if agent == 'hermes':
        return collect_hermes()
    state = 'unknown'
    if agent == 'crewai':
        lab = pathlib.Path.home() / 'haress-crew-lab' / 'lab.sh'
        if lab.is_file():
            try:
                result = subprocess.run([str(lab), 'status'], capture_output=True, timeout=10, check=False)
                state = 'lab_ready' if result.returncode == 0 and b'READY:' in result.stdout else 'lab_unavailable'
            except (OSError, subprocess.TimeoutExpired):
                pass
    elif agent == 'opencode':
        binary = shutil.which('opencode')
        if binary:
            try:
                result = subprocess.run([binary,'--version'], capture_output=True, timeout=8, check=False)
                if result.returncode == 0 and result.stdout.strip():
                    state = 'installed'
            except (OSError, subprocess.TimeoutExpired):
                pass
        else:
            state = 'unavailable'
    return dict(agent=agent, observedAt=int(time.time()*1000), state=state)
class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None
def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--agent', choices=['hermes','crewai','opencode','center'], default='hermes')
    parser.add_argument('--send', action='store_true')
    args = parser.parse_args()
    body = json.dumps(collect(args.agent), separators=(',', ':')).encode()
    if not args.send:
        print(body.decode())
        return
    key = os.environ.get(args.agent.upper() + '_HEARTBEAT_KEY', '')
    if len(key) < 32:
        raise SystemExit('Dedicated heartbeat key not configured')
    sig = hmac.new(key.encode(), body, hashlib.sha256).hexdigest()
    req = urllib.request.Request('https://horrass96.com/api/agent-heartbeat', data=body,
        headers={'Content-Type':'application/json','X-Haress-Signature':sig})
    with urllib.request.build_opener(NoRedirect()).open(req, timeout=10) as response:
        if response.status != 200 or json.loads(response.read(1024)).get('accepted') is not True:
            raise SystemExit('Heartbeat not confirmed')
        print('Heartbeat accepted')
if __name__ == '__main__':
    main()
