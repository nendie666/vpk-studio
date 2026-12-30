; Also list the Tauri association in Open With when another app is the default.
!macro NSIS_HOOK_POSTINSTALL
  WriteRegStr SHELL_CONTEXT "Software\Classes\.vpk\OpenWithProgids" "VPK Studio" ""
  WriteRegStr SHELL_CONTEXT "Software\Classes\VPK Studio\Application" "ApplicationName" "VPK Studio"
!macroend

!macro NSIS_HOOK_PREUNINSTALL
  DeleteRegValue SHELL_CONTEXT "Software\Classes\.vpk\OpenWithProgids" "VPK Studio"
!macroend
