import ctypes,sys,time,json
from ctypes import wintypes as W
from pathlib import Path
from PIL import ImageGrab
u=ctypes.windll.user32
u.SetProcessDPIAware()
windows=[]
@ctypes.WINFUNCTYPE(W.BOOL,W.HWND,W.LPARAM)
def callback(h,l):
 if u.IsWindowVisible(h):
  b=ctypes.create_unicode_buffer(1024);u.GetWindowTextW(h,b,1024)
  p=W.DWORD();u.GetWindowThreadProcessId(h,ctypes.byref(p))
  if b.value: windows.append({'handle':h,'pid':p.value,'title':b.value})
 return True
u.EnumWindows(callback,0)
print(json.dumps(windows))
if len(sys.argv)>1:
 action=sys.argv[1]
 main=next(w for w in windows if w['title'].endswith('Ableton Live 12 Suite'))
 h=main['handle']
 if u.IsIconic(h):u.ShowWindow(h,9)
 if action not in ('click','saveclick','path'):
  u.keybd_event(0x12,0,0,0);u.keybd_event(0x12,0,2,0)
 u.GetLastActivePopup.restype=W.HWND
 u.SetForegroundWindow(u.GetLastActivePopup(h));time.sleep(.4)
 p=W.DWORD();u.GetWindowThreadProcessId(u.GetForegroundWindow(),ctypes.byref(p))
 assert p.value==main['pid'],'Focus failed'
 def keys(*ks):
  for k in ks:u.keybd_event(k,0,0,0)
  time.sleep(.1)
  for k in reversed(ks):u.keybd_event(k,0,2,0)
 def paste(s):
  import subprocess
  subprocess.run(['powershell','-NoProfile','-Command',"Set-Clipboard -Value '"+s.replace("'","''")+"'"],check=True,creationflags=0x08000000)
  keys(0x11,0x56)
 if action=='autosave':
  rect=W.RECT();u.GetWindowRect(h,ctypes.byref(rect))
  my=38 if u.IsZoomed(h) else 43
  def click(x,y):
   u.SetCursorPos(x,y);u.mouse_event(2,0,0,0,0);u.mouse_event(4,0,0,0,0);time.sleep(.4)
  click(rect.left+20,rect.top+my)
  click(rect.left+80,rect.top+my+227)
  time.sleep(2)
  ImageGrab.grab().save(Path(__file__).parent/'before-path.png')
  paste(sys.argv[2]);time.sleep(.4);keys(0x0d);time.sleep(3)
  ImageGrab.grab().save(Path(__file__).parent/'desktop.png');sys.exit(0)
 if action=='menu':
  rect=W.RECT();u.GetWindowRect(h,ctypes.byref(rect))
  u.SetCursorPos(rect.left+20,rect.top+43);u.mouse_event(2,0,0,0,0);u.mouse_event(4,0,0,0,0);time.sleep(.5)
  ImageGrab.grab().save(Path(__file__).parent/'desktop.png');sys.exit(0)
 if action=='click':
  x,y=map(int,sys.argv[2:4]);u.SetCursorPos(x,y);u.mouse_event(2,0,0,0,0);u.mouse_event(4,0,0,0,0);time.sleep(1)
  ImageGrab.grab().save(Path(__file__).parent/'desktop.png');sys.exit(0)
 if action=='saveclick':
  x,y=map(int,sys.argv[2:4]);u.SetCursorPos(x,y);u.mouse_event(2,0,0,0,0);u.mouse_event(4,0,0,0,0);time.sleep(2)
  ImageGrab.grab().save(Path(__file__).parent/'before-path.png')
  keys(0x11,0x41);paste(sys.argv[4]);time.sleep(.3);keys(0x0d);time.sleep(3)
  ImageGrab.grab().save(Path(__file__).parent/'desktop.png');sys.exit(0)
 if action in ('save','open'):
  keys(0x11,0x10,0x53) if action=='save' else keys(0x11,0x4f)
  time.sleep(2)
  ImageGrab.grab().save(Path(__file__).parent/'before-path.png')
  keys(0x11,0x41);paste(sys.argv[2]);time.sleep(.3);keys(0x0d);time.sleep(3)
 elif action=='path':
  keys(0x11,0x41);paste(sys.argv[2]);time.sleep(.3);keys(0x0d);time.sleep(3)
 elif action=='shot':pass
 else:raise ValueError(action)
ImageGrab.grab().save(Path(__file__).parent/'desktop.png')
