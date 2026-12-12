param([string]$Keys = '', [string]$Shot = 'live-window.png')
Add-Type @'
using System;
using System.Runtime.InteropServices;
public class LiveWindow {
 [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
 [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
 [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h,int n);
 [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h,out RECT r);
 [DllImport("user32.dll")] public static extern IntPtr GetLastActivePopup(IntPtr h);
 [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h,out uint pid);
 [DllImport("user32.dll")] public static extern void keybd_event(byte v,byte s,uint f,UIntPtr e);
 public struct RECT {public int Left,Top,Right,Bottom;}
}
'@
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
$liveProcess = Get-Process | Where-Object { $_.ProcessName -eq 'Ableton Live 12 Suite' }
$handle = $liveProcess.MainWindowHandle
$null = [LiveWindow]::ShowWindow($handle,9)
[LiveWindow]::keybd_event(0x12,0,0,[UIntPtr]::Zero)
[LiveWindow]::keybd_event(0x12,0,2,[UIntPtr]::Zero)
$popup = [LiveWindow]::GetLastActivePopup($handle)
$null = [LiveWindow]::SetForegroundWindow($popup)
Start-Sleep -Milliseconds 300
$foreground = [LiveWindow]::GetForegroundWindow()
$foregroundProcess = [uint32]0
$null = [LiveWindow]::GetWindowThreadProcessId($foreground,[ref]$foregroundProcess)
if ($foregroundProcess -ne $liveProcess.Id) { throw "Ableton did not receive focus; no keys sent." }
if ($Keys) { [System.Windows.Forms.SendKeys]::SendWait($Keys) }
Start-Sleep -Seconds 1
$bounds = New-Object LiveWindow+RECT
$null = [LiveWindow]::GetWindowRect($handle,[ref]$bounds)
$bitmap = New-Object System.Drawing.Bitmap(($bounds.Right-$bounds.Left),($bounds.Bottom-$bounds.Top))
$graphics = [System.Drawing.Graphics]::FromImage($bitmap)
$graphics.CopyFromScreen($bounds.Left,$bounds.Top,0,0,$bitmap.Size)
$bitmap.Save((Join-Path $PSScriptRoot $Shot))
$graphics.Dispose()
$bitmap.Dispose()
Write-Output "$($liveProcess.MainWindowTitle) bounds $($bounds.Left),$($bounds.Top),$($bounds.Right),$($bounds.Bottom)"
