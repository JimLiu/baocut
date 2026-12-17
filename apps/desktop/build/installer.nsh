!define BAOCUT_URL_KEY "Software\Classes\baocut"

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
