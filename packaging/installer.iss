; Instalador de spotify2soulseek (Inno Setup 6).
;
; Compilar:  ISCC.exe /DAppVersion=1.4.0 packaging\installer.iss
; Entrada:   dist\spotify2soulseek\  (salida de PyInstaller)
; Salida:    dist\spotify2soulseek-setup.exe
;
; Se instala solo para el usuario actual (sin administrador) en
; %LOCALAPPDATA%\Programs\spotify2soulseek: así el auto-actualizador puede
; reemplazar archivos y los datos (data\) quedan junto al exe.

#ifndef AppVersion
  #define AppVersion "0.0.0"
#endif
; Carpeta de PyInstaller a empaquetar (build.ps1 pasa una copia sin datos personales).
#ifndef SourceDir
  #define SourceDir "..\dist\spotify2soulseek"
#endif

#define AppName "spotify2soulseek"
#define AppExe "spotify2soulseek.exe"

[Setup]
AppId={{6F1C2B9E-6A2D-4C1B-9E37-2F5A7D3C8B41}
AppName={#AppName}
AppVersion={#AppVersion}
AppVerName={#AppName} {#AppVersion}
AppPublisher=rickypcyt
AppPublisherURL=https://spotify2soulseek-dl.vercel.app/
AppSupportURL=https://github.com/rickypcyt/spotify2soulseekDL
DefaultDirName={localappdata}\Programs\{#AppName}
DisableDirPage=yes
DisableProgramGroupPage=yes
DisableReadyPage=yes
PrivilegesRequired=lowest
OutputDir=..\dist
OutputBaseFilename=spotify2soulseek-setup
SetupIconFile=icon.ico
UninstallDisplayIcon={app}\{#AppExe}
Compression=lzma2/ultra64
SolidCompression=yes
; Comprime en paralelo (varios hilos): el build tarda bastante menos.
LZMAUseSeparateProcess=yes
LZMANumBlockThreads=4
WizardStyle=modern
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
CloseApplications=force
RestartApplications=no

[Languages]
Name: "spanish"; MessagesFile: "compiler:Languages\Spanish.isl"

[Tasks]
Name: "desktopicon"; Description: "Crear acceso directo en el escritorio"; GroupDescription: "Accesos directos:"
Name: "autostart"; Description: "Iniciar spotify2soulseek con Windows (en segundo plano)"; GroupDescription: "Opciones:"

[Files]
Source: "{#SourceDir}\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs createallsubdirs; Excludes: "\data,\slskd,\slskd.exe,\ffmpeg.exe,\yt-dlp.exe,\deno.exe,\wwwroot,\_update*"

[Icons]
Name: "{userprograms}\{#AppName}"; Filename: "{app}\{#AppExe}"
Name: "{userdesktop}\{#AppName}"; Filename: "{app}\{#AppExe}"; Tasks: desktopicon

[Registry]
; Mismo valor que el menú «Iniciar con Windows» de la bandeja (backend/desktop.py).
Root: HKCU; Subkey: "Software\Microsoft\Windows\CurrentVersion\Run"; ValueType: string; ValueName: "{#AppName}"; ValueData: """{app}\{#AppExe}"" --background"; Flags: uninsdeletevalue; Tasks: autostart
; Protocolo spotify2soulseek:// para abrir la app desde la web (la app también lo
; registra al arrancar; aquí se declara para que el desinstalador lo borre).
Root: HKCU; Subkey: "Software\Classes\spotify2soulseek"; ValueType: string; ValueName: ""; ValueData: "URL:spotify2soulseek"; Flags: uninsdeletekey
Root: HKCU; Subkey: "Software\Classes\spotify2soulseek"; ValueType: string; ValueName: "URL Protocol"; ValueData: ""
Root: HKCU; Subkey: "Software\Classes\spotify2soulseek\DefaultIcon"; ValueType: string; ValueName: ""; ValueData: """{app}\{#AppExe}"",0"
Root: HKCU; Subkey: "Software\Classes\spotify2soulseek\shell\open\command"; ValueType: string; ValueName: ""; ValueData: """{app}\{#AppExe}"" --from-web ""%1"""

[Run]
Filename: "{app}\{#AppExe}"; Description: "Abrir spotify2soulseek"; Flags: nowait postinstall skipifsilent

[UninstallRun]
Filename: "{sys}\taskkill.exe"; Parameters: "/F /IM {#AppExe}"; Flags: runhidden; RunOnceId: "KillApp"
Filename: "{sys}\taskkill.exe"; Parameters: "/F /IM slskd.exe"; Flags: runhidden; RunOnceId: "KillSlskd"

[UninstallDelete]
; Herramientas descargadas en el primer uso (los datos del usuario en data\ se conservan).
Type: files; Name: "{app}\slskd.exe"
Type: files; Name: "{app}\ffmpeg.exe"
Type: files; Name: "{app}\yt-dlp.exe"
Type: files; Name: "{app}\deno.exe"
Type: filesandordirs; Name: "{app}\slskd"
Type: filesandordirs; Name: "{app}\wwwroot"

[Code]
// Antes de instalar o actualizar: cierra la app y slskd si están abiertos.
function PrepareToInstall(var NeedsRestart: Boolean): String;
var
  ResultCode: Integer;
begin
  Exec(ExpandConstant('{sys}\taskkill.exe'), '/F /IM {#AppExe}', '', SW_HIDE, ewWaitUntilTerminated, ResultCode);
  Exec(ExpandConstant('{sys}\taskkill.exe'), '/F /IM slskd.exe', '', SW_HIDE, ewWaitUntilTerminated, ResultCode);
  Result := '';
end;
