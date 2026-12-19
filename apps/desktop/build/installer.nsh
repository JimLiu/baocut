!define BAOCUT_URL_KEY "Software\Classes\baocut"

; Per-user only (no administrator; in-app updates replace files silently without elevation): skip the assisted
; installer's "install for whom" page. The uninstaller keeps electron-builder's own detection.
!macro customInstallMode
  !ifndef BUILD_UNINSTALLER
    StrCpy $isForceCurrentInstall "1"
  !endif
!macroend

; Silent installs (/D=, in-app updates) never show the directory page: apply the same folder rule up front.
!macro customInit
  Call baocutOwnInstallDir
!macroend

; Inserted right after the directory page (installer only). Uninstalling and every update empty the install folder
; (RMDir /r), so BaoCut must have it to itself.
!macro customPageAfterChangeDir
  ; Never shown: its creator settles $INSTDIR before electron-builder's instFilesPre, then skips the page.
  Page custom baocutOwnInstallDirPage

  Function baocutOwnInstallDirPage
    Call baocutOwnInstallDir
    Abort
  FunctionEnd

  ; Pushes 1 when the folder popped from the stack can be BaoCut's alone: missing, empty, or an earlier install
  ; (its uninstaller is there); 0 otherwise, including a file of that name or a folder that cannot be listed.
  Function baocutDirFree
    Exch $R0
    Push $R1
    Push $R2
    Push $R3
    StrCpy $R1 "1"
    ${If} ${FileExists} "$R0\${UNINSTALL_FILENAME}"
      StrCpy $R1 "1"
    ${ElseIf} ${FileExists} "$R0\*.*"
      ClearErrors
      FindFirst $R2 $R3 "$R0\*.*"
      ${If} $R3 == ""
        StrCpy $R1 "0"
      ${EndIf}
      ${DoWhile} $R3 != ""
        ${If} $R3 != "."
        ${AndIf} $R3 != ".."
          StrCpy $R1 "0"
          ${ExitDo}
        ${EndIf}
        FindNext $R2 $R3
      ${Loop}
      FindClose $R2
    ${ElseIf} ${FileExists} "$R0"
      StrCpy $R1 "0"
    ${EndIf}
    StrCpy $R0 $R1
    Pop $R3
    Pop $R2
    Pop $R1
    Exch $R0
  FunctionEnd

  ; Keeps $INSTDIR when it names BaoCut and is free; otherwise installs into the first free "BaoCut", "BaoCut 2", ...
  ; inside it, so a drive root or a folder of the user's own (such as the projects folder) is never emptied.
  ; The result always contains APP_FILENAME, which leaves electron-builder's instFilesPre nothing to append.
  Function baocutOwnInstallDir
    Push $R0
    Push $R1
    Push $R2
    StrCpy $R0 $INSTDIR "" -1
    ${If} $R0 == "\"
      StrCpy $INSTDIR $INSTDIR -1
    ${EndIf}
    StrCpy $R2 "0"
    ${StrContains} $R0 "${APP_FILENAME}" $INSTDIR
    ${If} $R0 != ""
      Push $INSTDIR
      Call baocutDirFree
      Pop $R2
    ${EndIf}
    ${If} $R2 != "1"
      StrCpy $R0 1
      ${Do}
        ${If} $R0 == 1
          StrCpy $R1 "$INSTDIR\${APP_FILENAME}"
        ${Else}
          StrCpy $R1 "$INSTDIR\${APP_FILENAME} $R0"
        ${EndIf}
        Push $R1
        Call baocutDirFree
        Pop $R2
        IntOp $R0 $R0 + 1
      ${LoopUntil} $R2 == "1"
      StrCpy $INSTDIR $R1
    ${EndIf}
    Pop $R2
    Pop $R1
    Pop $R0
  FunctionEnd
!macroend

!macro customInstall
  WriteRegStr SHELL_CONTEXT "${BAOCUT_URL_KEY}" "" "URL:BaoCut"
  WriteRegStr SHELL_CONTEXT "${BAOCUT_URL_KEY}" "URL Protocol" ""
  WriteRegStr SHELL_CONTEXT "${BAOCUT_URL_KEY}\DefaultIcon" "" '"$appExe",0'
  WriteRegStr SHELL_CONTEXT "${BAOCUT_URL_KEY}\shell\open\command" "" '"$appExe" -- "%1"'
!macroend

!macro customUnInstall
  ReadRegStr $R0 SHELL_CONTEXT "${BAOCUT_URL_KEY}\shell\open\command" ""
  ${If} $R0 == '"$INSTDIR\${APP_EXECUTABLE_FILENAME}" -- "%1"'
    DeleteRegKey SHELL_CONTEXT "${BAOCUT_URL_KEY}"
  ${EndIf}
!macroend
