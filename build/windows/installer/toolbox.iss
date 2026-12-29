; Toolbox for Windows: a click-through installer (Inno Setup 6.4+, built by
; make-installer.ps1, which passes the defines below). See docs/DECISIONS.md
; "Windows installer (2026-12-28)".
;
; - Installs for the current user only (%LOCALAPPDATA%\Programs\Toolbox): no
;   administrator prompt, the same place the app's data already belongs to.
; - Installs one file, toolbox.exe. Everything the app makes (the Library,
;   workspaces, settings, tool packs, caches) lives elsewhere and is never
;   touched by Setup or Uninstall.
; - Installs the WebView2 runtime only when Windows doesn't have it.
; - Never closes Toolbox by itself: if it is open, Setup asks the person to quit
;   it (the tray's "Quit Toolbox"), because Focus sessions may refuse to quit.

#ifndef AppVersion
  #define AppVersion "0.1.0"
#endif
#ifndef AppExe
  #define AppExe "..\..\..\bin\toolbox.exe"
#endif
#ifndef WorkDir
  #define WorkDir "..\..\..\bin\installer-work"
#endif
#ifndef OutDir
  #define OutDir "..\..\..\bin"
#endif

#define AppName "Toolbox"
#define ExeName "toolbox.exe"

[Setup]
; Never change AppId: it is how a new installer finds the installed copy.
AppId={{DF60F9E2-4726-4E99-B39F-F058C841678F}
AppName={#AppName}
AppVersion={#AppVersion}
AppVerName={#AppName} {#AppVersion}
AppPublisher={#AppName}
AppCopyright=Personal use
VersionInfoVersion={#AppVersion}
VersionInfoProductName={#AppName}
VersionInfoDescription={#AppName} Setup
DefaultDirName={autopf}\{#AppName}
DisableProgramGroupPage=yes
DisableWelcomePage=no
PrivilegesRequired=lowest
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
; WebView2 needs Windows 10 1809 or later.
MinVersion=10.0.17763
OutputDir={#OutDir}
OutputBaseFilename=Toolbox-Setup-{#AppVersion}
SetupIconFile=..\icon.ico
UninstallDisplayIcon={app}\{#ExeName}
UninstallDisplayName={#AppName}
WizardStyle=modern dynamic
WizardImageFile={#WorkDir}\wizard-164.png,{#WorkDir}\wizard-328.png
WizardSmallImageFile={#WorkDir}\wizard-small-58.png,{#WorkDir}\wizard-small-116.png
Compression=lzma2/max
SolidCompression=yes
CloseApplications=no
RestartApplications=no

[Languages]
Name: "english"; MessagesFile: "compiler:Default.isl"

[Messages]
WelcomeLabel2=This will install [name/ver] on this computer, just for you, so no administrator password is needed.%n%nIf you already have Toolbox, it is updated. Your Library, projects, settings and downloaded tools stay exactly as they are.
FinishedLabel=Toolbox is installed. Open it from the Start menu{code:DesktopNote}.
ConfirmUninstall=Remove %1 from this computer?%n%nYour Library, projects, settings and downloaded tools are not removed.
UninstalledAll=%1 was removed.%n%nYour Library, projects and settings are still on this computer, so installing Toolbox again picks up where you left off.

[Tasks]
Name: "desktopicon"; Description: "Put a Toolbox shortcut on the desktop"; GroupDescription: "Shortcuts:"

[Files]
Source: "{#AppExe}"; DestDir: "{app}"; DestName: "{#ExeName}"; Flags: ignoreversion
Source: "{#WorkDir}\MicrosoftEdgeWebview2Setup.exe"; DestDir: "{tmp}"; Flags: deleteafterinstall; Check: NeedsWebView2

[Icons]
Name: "{autoprograms}\{#AppName}"; Filename: "{app}\{#ExeName}"
Name: "{autodesktop}\{#AppName}"; Filename: "{app}\{#ExeName}"; Tasks: desktopicon

[Run]
Filename: "{tmp}\MicrosoftEdgeWebview2Setup.exe"; Parameters: "/silent /install"; StatusMsg: "Installing Microsoft Edge WebView2 (Toolbox draws its windows with it)..."; Check: NeedsWebView2; Flags: waituntilterminated
Filename: "{app}\{#ExeName}"; Description: "Open Toolbox now"; Flags: nowait postinstall skipifsilent

[Code]
const
  WebView2Client = 'Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}';
  RunKey = 'Software\Microsoft\Windows\CurrentVersion\Run';
  QuitFirst = 'Toolbox is open. Quit it first: right-click its icon in the taskbar tray and choose "Quit Toolbox".' + #13#10#13#10 + 'Then click Retry.';

function HasWebView2At(RootKey: Integer; const SubKey: String): Boolean;
var
  V: String;
begin
  Result := RegQueryStringValue(RootKey, SubKey, 'pv', V) and (V <> '') and (V <> '0.0.0.0');
end;

{ The runtime registers itself per machine (32-bit view) or per user. }
function NeedsWebView2: Boolean;
begin
  Result := not (HasWebView2At(HKLM32, 'SOFTWARE\' + WebView2Client) or
                 HasWebView2At(HKLM64, 'SOFTWARE\WOW6432Node\' + WebView2Client) or
                 HasWebView2At(HKCU, 'Software\' + WebView2Client));
end;

{ A running exe can't be opened for writing. }
function IsFileLocked(const Path: String): Boolean;
var
  S: TFileStream;
begin
  Result := False;
  if not FileExists(Path) then
    Exit;
  try
    S := TFileStream.Create(Path, fmOpenReadWrite or fmShareExclusive);
    S.Free;
  except
    Result := True;
  end;
end;

{ True once the installed Toolbox isn't running (the person quit it), False if they gave up. }
function WaitForQuit: Boolean;
var
  Exe: String;
begin
  Result := True;
  Exe := ExpandConstant('{app}\{#ExeName}');
  while IsFileLocked(Exe) do
    if SuppressibleMsgBox(QuitFirst, mbInformation, MB_RETRYCANCEL, IDCANCEL) = IDCANCEL then
    begin
      Result := False;
      Exit;
    end;
end;

function PrepareToInstall(var NeedsRestart: Boolean): String;
begin
  Result := '';
  if not WaitForQuit then
    Result := 'Toolbox is still open. Quit it, then run Setup again.';
end;

function DesktopNote(Param: String): String;
begin
  Result := '';
  if WizardIsTaskSelected('desktopicon') then
    Result := ' or the desktop';
end;

function InitializeUninstall: Boolean;
begin
  Result := WaitForQuit;
end;

{ Toolbox's "Start at login" writes a Run value naming its exe: remove the ones
  that point at this copy, so Windows doesn't try to start a missing program. }
procedure RemoveLoginItems;
var
  Names: TArrayOfString;
  Data, Exe: String;
  I: Integer;
begin
  Exe := Lowercase(ExpandConstant('{app}\{#ExeName}'));
  if not RegGetValueNames(HKCU, RunKey, Names) then
    Exit;
  for I := 0 to GetArrayLength(Names) - 1 do
    if RegQueryStringValue(HKCU, RunKey, Names[I], Data) and (Pos(Exe, Lowercase(Data)) > 0) then
      RegDeleteValue(HKCU, RunKey, Names[I]);
end;

procedure CurUninstallStepChanged(CurUninstallStep: TUninstallStep);
begin
  if CurUninstallStep = usUninstall then
    RemoveLoginItems;
end;
