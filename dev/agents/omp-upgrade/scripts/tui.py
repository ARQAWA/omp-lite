# Drives the OMP interface in a pseudo-terminal: status line, guard silence, model picker, one turn, exit.
# python3 tui.py <dir> <model> <thinking> <json: title, outside, inside, noModels, turnMark, status>. Prints {check: bool}.
import fcntl, json, os, pty, re, select, struct, sys, termios, time

folder, model, thinking, want = sys.argv[1], sys.argv[2], sys.argv[3], json.loads(sys.argv[4])
session_id = "018f0e2a-1234-7abc-8def-1234567890ab"
session_dir = os.path.join(folder, "sessions")
os.makedirs(session_dir, exist_ok=True)
pid, fd = pty.fork()
if pid == 0:
    os.chdir(folder)
    os.environ["TERM"] = "xterm-256color"
    os.execvp("omp", ["omp", "--model", model, "--thinking", thinking, "--session-dir", session_dir, "--session-id", session_id])
fcntl.ioctl(fd, termios.TIOCSWINSZ, struct.pack("HHHH", 45, 160, 0, 0))
seen = ""

def pump(seconds):
    global seen
    end = time.time() + seconds
    while time.time() < end:
        if select.select([fd], [], [], 0.1)[0]:
            try:
                chunk = os.read(fd, 65536)
                if not chunk:
                    return
                seen += chunk.decode("utf-8", "replace")
            except OSError:
                return

def plain(text):
    return re.sub(r"\x1b\[[0-9;:?<>=]*[A-Za-z~]|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|\x1b[=>()][0-9A-B]?", "", text)

def wait(text, seconds, start=0):
    end = None if seconds is None else time.time() + seconds
    while end is None or time.time() < end:
        if text in plain(seen[start:]):
            return True
        if os.waitpid(pid, os.WNOHANG)[0] == pid:
            sys.exit("omp exited before " + text)
        pump(0.3)
    return False

def send(text, pause=0.0):
    for part in ([text] if not pause else text):
        os.write(fd, part.encode())
        time.sleep(pause)

def has_session_id(path):
    with open(path, "rb") as file:
        prefix = file.read(1024 * 1024).decode("utf-8", "replace").lstrip()
    try:
        decoder = json.JSONDecoder()
        header, end = decoder.raw_decode(prefix)
        if header.get("type") == "title":
            header, _ = decoder.raw_decode(prefix[end:].lstrip())
        return header.get("type") == "session" and header.get("id") == session_id
    except json.JSONDecodeError:
        return False

out = {}
out["статуслайн"] = wait(want["status"], 40)
out["полный ID сессии"] = wait(want["sessionId"] + session_id, 10)
pump(3)
send("\x1b[1;2A")
out["пикер открылся"] = wait(want["title"], 10)
mark = len(seen)
send(want["outside"], 0.05)
out["пикер: модели вне списка нет"] = wait(want["noModels"], 5, mark)
send("\x7f" * len(want["outside"]), 0.05)
mark = len(seen)
send(want["inside"], 0.05)
pump(1.5)
out["пикер: модель из списка есть"] = "›" in plain(seen[mark:])
send("\x1b")
pump(1)
mark = len(seen)
send("Read a.txt with the read tool, then reply ok.")
time.sleep(0.5)
send("\r")
out["время хода"] = wait(want["turnMark"], None, mark)
out["ID совпадает с записью"] = any(
    has_session_id(os.path.join(root, name))
    for root, _, files in os.walk(session_dir) for name in files if name.endswith(".jsonl")
)
send("/exit", 0.4)
time.sleep(2)
send("\r")
end = time.time() + 10
gone = False
while time.time() < end and not gone:
    pump(0.3)
    gone = os.waitpid(pid, os.WNOHANG)[0] == pid
out["выход"] = gone
if not gone:
    os.kill(pid, 9)
    os.waitpid(pid, 0)
pump(0.3)
out["сторож молчит"] = out["время хода"] and "\u2713 read a.txt" in plain(seen[mark:]) and "rqw-base-tools:" not in plain(seen)
open(os.path.join(folder, "tty.raw"), "w").write(seen)
print(json.dumps(out, ensure_ascii=False))
