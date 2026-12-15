param([string]$InputFile,[string]$OutputFile,[switch]$Cleanup)
$ErrorActionPreference='Stop'
$owner=$OutputFile+'.owner'
$token=[IO.Path]::GetFileNameWithoutExtension($OutputFile)
Add-Type @"
using System;
using System.Text;
using System.Runtime.InteropServices;
public class WordWindow {
 public delegate bool Callback(IntPtr window, IntPtr data);
 [DllImport("user32.dll")] static extern bool EnumWindows(Callback cb, IntPtr data);
 [DllImport("user32.dll")] public static extern int GetWindowThreadProcessId(IntPtr h, out int id);
 [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
 [DllImport("user32.dll",CharSet=CharSet.Unicode)] static extern int GetWindowText(IntPtr h,StringBuilder s,int len);
 [DllImport("user32.dll",CharSet=CharSet.Unicode)] static extern int GetClassName(IntPtr h,StringBuilder s,int len);
 public static int Find(string token,int target,string source){
  int result=0;
  EnumWindows((h,d)=>{
   int id;GetWindowThreadProcessId(h,out id);
   if(target!=0 && id!=target)return true;
   if(IsWindowVisible(h)){if(target!=0){result=-1;return false;}return true;}
   var s=new StringBuilder(1024);GetClassName(h,s,1024);
   if(s.ToString()!="OpusApp")return true;
   GetWindowText(h,s,1024);string title=s.ToString();
   if(target==0){if(title==token){result=id;return false;}}
   else if(title.Length==0)return true; else if(title==token||title.StartsWith(source)){result=id;}
   else {result=-1;return false;}
   return true;
  },IntPtr.Zero);
  return result;
 }
}
"@
if($Cleanup){
    if(!(Test-Path -LiteralPath $owner)){exit 0}
    $id,$ticks=([IO.File]::ReadAllText($owner)).Split(',')
    $p=Get-Process -Id ([int]$id) -ErrorAction SilentlyContinue
    if(!$p -or $p.ProcessName -ne 'WINWORD' -or $p.StartTime.ToUniversalTime().Ticks -ne [long]$ticks){exit 0}
    if($p.WaitForExit(2500)){exit 0}
    $cmd=(Get-CimInstance Win32_Process -Filter "ProcessId=$id").CommandLine
    if($cmd -match '(?i)/Automation\s+-Embedding\s*$' -and [WordWindow]::Find($token,$p.Id,[IO.Path]::GetFileNameWithoutExtension($InputFile)) -eq $p.Id){
        $p.Kill()
        [void]$p.WaitForExit(3000)
    }
    exit 0
}
$existing=@(Get-Process WINWORD -ErrorAction SilentlyContinue | ForEach-Object {$_.Id})
function Save-Owner([int]$processId){
    if($processId -le 0 -or $processId -in $existing){return}
    $p=Get-Process -Id $processId
    if($p.ProcessName -eq 'WINWORD'){[IO.File]::WriteAllText($owner,"$processId,"+$p.StartTime.ToUniversalTime().Ticks)}
}
function Release-Object($obj){
    if($null -ne $obj){try{[void][Runtime.InteropServices.Marshal]::FinalReleaseComObject($obj)}catch{}}
}
try {
    $word=New-Object -ComObject Word.Application
    $docs=$word.Documents
    if($docs.Count -ne 0 -or $word.Visible){throw 'Word already open'}
    $own=$true
    $word.Caption=$token
    Save-Owner ([WordWindow]::Find($token,0,''))
    $word.DisplayAlerts=0
    $word.AutomationSecurity=3
    $opts=$word.Options
    $links=$opts.UpdateLinksAtOpen
    $opts.UpdateLinksAtOpen=$false
    $password=[guid]::NewGuid().ToString('N').Substring(0,12)
    $doc=$docs.OpenNoRepairDialog($InputFile,$false,$true,$false,$password,$password,$false,$password,$password,0,0,$false,$false,0,$true)
    try{
        $window=$doc.ActiveWindow
        $procId=0
        [void][WordWindow]::GetWindowThreadProcessId([IntPtr]$window.Hwnd,[ref]$procId)
        Save-Owner $procId
    }catch{}finally{Release-Object $window}
    $doc.ExportAsFixedFormat($OutputFile,17)
} catch {
    [Console]::Error.WriteLine('WORD_EXPORT_FAILED '+$_.Exception.HResult)
    exit 1
} finally {
    if($null -ne $doc){try{$doc.Close(0)}catch{}}
    Release-Object $doc
    if($null -ne $links){try{$opts.UpdateLinksAtOpen=$links}catch{}}
    Release-Object $opts
    if($own){try{if($docs.Count -eq 0 -and !$word.Visible){$word.Quit(0)}}catch{}}
    Release-Object $docs
    Release-Object $word
    [GC]::Collect()
    [GC]::WaitForPendingFinalizers()
}
