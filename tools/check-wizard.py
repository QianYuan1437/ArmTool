"""Drive the actual NSIS wizard on an isolated Windows Actions runner."""
import argparse
import json
import ctypes as C
from ctypes import wintypes as W
import os
from pathlib import Path
import subprocess
import tempfile
import time

user = C.windll.user32
callback = C.WINFUNCTYPE(W.BOOL, W.HWND, W.LPARAM)
user.SendMessageW.argtypes = [W.HWND, W.UINT, W.WPARAM, W.LPARAM]
user.PostMessageW.argtypes = [W.HWND, W.UINT, W.WPARAM, W.LPARAM]



def windows(parent=None):
    handles = []
    collect = callback(lambda h, _: handles.append(h) or True)
    if parent:
        user.EnumChildWindows(parent, collect, 0)
    else:
        user.EnumWindows(collect, 0)
    return [h for h in handles if user.IsWindowVisible(h)]


def caption(h):
    buf = C.create_unicode_buffer(1024)
    user.GetWindowTextW(h, buf, len(buf))
    return buf.value


def class_name(h):
    buf = C.create_unicode_buffer(80)
    user.GetClassNameW(h, buf, len(buf))
    return buf.value


def owned(h, process):
    pid = W.DWORD()
    user.GetWindowThreadProcessId(h, C.byref(pid))
    return pid.value == process.pid


def folder(csidl):
    buf = C.create_unicode_buffer(260)
    assert C.windll.shell32.SHGetFolderPathW(None, csidl, None, 0, buf) == 0
    return Path(buf.value)


parser = argparse.ArgumentParser()
parser.add_argument('--preview', action='store_true', help='Check the wizard up to the last step before installation.')
preview = parser.parse_args().preview
version = json.loads(Path('package.json').read_text(encoding='utf-8'))['version']
installer = Path('release') / f'ArmTool-{version}-win-x64.exe'
destination = Path(tempfile.mkdtemp(prefix='wizard-',dir=os.environ.get('RUNNER_TEMP'))) / 'ArmTool'
desktop = folder(0x10) / 'ArmTool.lnk'
start = folder(0x02) / 'ArmTool.lnk'
if not preview:
    assert not desktop.exists() and not start.exists()
process = subprocess.Popen([str(installer.resolve()), '/currentuser'])
visited = set()
went_back = False
returned_to_directory = False
last_page = None
deadline = time.monotonic() + 150
while process.poll() is None and time.monotonic() < deadline:
    time.sleep(.35)
    for dialog in windows():
        if not owned(dialog, process) or class_name(dialog) != '#32770':
            continue
        controls = windows(dialog)
        advance = next((h for h in controls if user.GetDlgCtrlID(h)==1 and user.IsWindowEnabled(h)), None)
        if not advance:
            continue
        # On the directory page NSIS uses edit control 1019.
        entry = next((h for h in controls if user.GetDlgCtrlID(h)==1019 and class_name(h)=='Edit'),None)
        if entry:
            text = C.create_unicode_buffer(str(destination))
            user.SendMessageW(entry,0x000C,0,C.addressof(text))
            visited.add('directory')
            if went_back:
                returned_to_directory = True
        shortcuts = {caption(h):h for h in controls if class_name(h)=='Button'}
        if 'Desktop shortcut' in shortcuts or '桌面快捷方式' in shortcuts:
            if went_back:
                if not returned_to_directory:
                    continue
                desktop_box = shortcuts.get('Desktop shortcut') or shortcuts['桌面快捷方式']
                start_box = shortcuts.get('Start menu shortcut') or shortcuts['开始菜单快捷方式']
                assert user.SendMessageW(desktop_box,0x00F0,0,0) == 1
                assert user.SendMessageW(start_box,0x00F0,0,0) == 0
                if preview:
                    process.terminate()
                    process.wait(timeout=10)
                    print('Verified directory, back navigation and retained shortcuts.')
                    raise SystemExit(0)
            for title, h in shortcuts.items():
                if title in ('Desktop shortcut','桌面快捷方式'):
                    user.SendMessageW(h,0x00F1,1,0)
                if title in ('Start menu shortcut','开始菜单快捷方式'):
                    user.SendMessageW(h,0x00F1,0,0)
            visited.add('shortcuts')
            if not went_back:
                back = next(h for h in controls if user.GetDlgCtrlID(h)==3)
                user.PostMessageW(dialog,0x0111,3,back)
                went_back = True
                break
        if (destination/'ArmTool.exe').exists():
            for label,h in shortcuts.items():
                if 'ArmTool' in label:
                    user.SendMessageW(h,0x00F1,0,0)
        page = tuple(caption(h) for h in controls if user.GetDlgCtrlID(h) in (1,1037))
        if page != last_page:
            print("Wizard:",page,flush=True)
            last_page = page
        if preview and ('install' in caption(advance).casefold() or '安装' in caption(advance)):
            process.terminate()
            raise RuntimeError('Stopped at install confirmation before expected shortcut checks')
        # Deliver the same BN_CLICKED command as the Next/Install button. A
        # hosted runner does not reliably activate an nsDialogs child window.
        user.PostMessageW(dialog,0x0111,1,advance)
        break

if process.poll() is None:
    for dialog in windows():
        if owned(dialog, process):
            print("Wizard controls:",[(user.GetDlgCtrlID(h),class_name(h),caption(h)) for h in windows(dialog)],flush=True)
    process.terminate()
    raise TimeoutError(f"Wizard did not finish. Visited {visited}")
assert process.returncode==0,(process.returncode,visited)
assert visited=={'directory','shortcuts'},visited
assert (destination/'ArmTool.exe').is_file()
assert desktop.is_file() and not start.exists()
print('Verified custom directory, desktop shortcut and start-menu opt-out.')
