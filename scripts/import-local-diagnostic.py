#!/usr/bin/env python3
"""Explicit operator import of an owner-signed, fixed diagnostic ticket. No network."""
import argparse, hashlib, hmac, json, os, pathlib, re, sqlite3, sys, time
ROLES={'research-check':'seragg','creative-check':'omaar'}
def import_ticket(raw,key,db,now=None):
    if len(raw)>2048 or len(key)<32: raise ValueError('invalid size or missing key')
    envelope=json.loads(raw)
    if not isinstance(envelope,dict) or set(envelope)!={'payload','signature'}: raise ValueError('invalid envelope')
    payload,sig=envelope['payload'],envelope['signature']
    if not isinstance(payload,str) or not isinstance(sig,str) or not re.fullmatch('[0-9a-f]{64}',sig): raise ValueError('invalid signature')
    if not hmac.compare_digest(hmac.new(key.encode(),payload.encode(),hashlib.sha256).hexdigest(),sig): raise ValueError('signature mismatch')
    item=json.loads(payload)
    if not isinstance(item,dict) or set(item)!={'v','id','kind','issuedAt','expiresAt'} or type(item['v']) is not int or item['v']!=1: raise ValueError('invalid ticket')
    jid,kind,issued,expires=(item[k] for k in ('id','kind','issuedAt','expiresAt'))
    now=int(time.time()*1000) if now is None else now
    if not isinstance(jid,str) or not re.fullmatch('[0-9a-f]{32}',jid) or not isinstance(kind,str) or kind not in ROLES: raise ValueError('unsupported job')
    if type(issued) is not int or type(expires) is not int or expires-issued!=300000 or issued>now+10000 or now>=expires: raise ValueError('expired or invalid ticket')
    with sqlite3.connect(db.resolve().as_uri()+'?mode=rw',uri=True,timeout=5) as conn:
        conn.execute('BEGIN IMMEDIATE')
        old=conn.execute('SELECT kind,worker FROM jobs WHERE id=?',(jid,)).fetchone()
        if old:
            if old!=(kind,ROLES[kind]): raise ValueError('job identity conflict')
            return {'id':jid,'status':'already_present'}
        conn.execute("INSERT INTO jobs(id,kind,worker,state) VALUES(?,?,?,'queued')",(jid,kind,ROLES[kind]))
    return {'id':jid,'status':'queued'}
def main():
    p=argparse.ArgumentParser();p.add_argument('--accept',action='store_true');args=p.parse_args()
    if not args.accept: p.error('explicit --accept required')
    try:
        raw=sys.stdin.buffer.read(2049)
        result=import_ticket(raw,os.environ.get('CENTER_DIAGNOSTIC_KEY',''),pathlib.Path.home()/'haress-command-center/jobs.sqlite3')
        print(json.dumps(result))
    except (ValueError,TypeError,KeyError,OSError,sqlite3.Error):
        sys.exit('Ticket rejected or queue unavailable')
if __name__=='__main__':main()
