"""Trusted leaf program; mounted with its input in the capability sandbox."""
import errno
import json
import os
import stat
import sys


def read_relative(root, name, maximum=65536):
    parts = name.split("/")
    if not parts or any(part in ("", ".", "..") for part in parts):
        raise ValueError("invalid input path")
    flags = os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW | os.O_CLOEXEC
    directory = os.open(root, flags)
    try:
        for part in parts[:-1]:
            next_fd = os.open(part, flags, dir_fd=directory)
            os.close(directory)
            directory = next_fd
        fd = os.open(parts[-1], os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK | os.O_CLOEXEC,
                     dir_fd=directory)
        with os.fdopen(fd, "rb") as stream:
            if not stat.S_ISREG(os.fstat(stream.fileno()).st_mode):
                raise ValueError("input is not a regular file")
            raw = stream.read(maximum + 1)
            if len(raw) > maximum:
                raise ValueError("input too large")
            return raw
    finally:
        os.close(directory)


def main():
    host_net, maximum, mode = sys.argv[1:]
    try:
        allowed_env = {"PWD": "/work", "LC_CTYPE": "C.UTF-8"}
        if str(os.stat("/proc/self/ns/net").st_ino) == host_net:
            return 78
        if any(allowed_env.get(k) != v for k, v in os.environ.items()):
            return 79
        fs = os.statvfs("/work")
        if not 0 < fs.f_blocks * fs.f_frsize <= int(maximum):
            return 80
        with open("/proc/self/mountinfo", encoding="utf-8") as mounts:
            if not any(line.split()[4] == "/work" and " - tmpfs " in line for line in mounts):
                return 80
    except OSError:
        return 80
    try:
        cases = json.loads(read_relative("/inputs", "report.json"))["tests"]
        if mode == "probe":
            try:
                with open("/inputs/report.json", "ab"):
                    return 80
            except OSError as error:
                if error.errno not in (errno.EACCES, errno.EPERM, errno.EROFS):
                    return 80
            # Verify enforcement, not merely the mount's reported capacity.
            try:
                with open("/work/.probe", "xb", buffering=0) as stream:
                    for _ in range(int(maximum) // 65536 + 2):
                        stream.write(b"x" * 65536)
                return 80
            except OSError as error:
                if error.errno not in (errno.ENOSPC, errno.EDQUOT):
                    return 80
            finally:
                try:
                    os.unlink("/work/.probe")
                except FileNotFoundError:
                    pass
        result = {key: cases.count(key) for key in ("passed", "failed", "skipped")}
        print(json.dumps({"total": len(cases), **result}, separators=(",", ":")))
        return 0
    except OSError as error:
        return 74 if error.errno in (errno.ENOSPC, errno.EDQUOT) else 65


if __name__ == "__main__":
    raise SystemExit(main())
