!include nsDialogs.nsh

!ifndef BUILD_UNINSTALLER
Var desktopBox
Var startBox
Var desktopChoice
Var startChoice
Var choicesVisited

LangString TasksTitle 1033 "Shortcuts"
LangString TasksText 1033 "Choose where ArmTool appears."
LangString DesktopText 1033 "Desktop shortcut"
LangString StartText 1033 "Start menu shortcut"
LangString TasksTitle 2052 "快捷方式"
LangString TasksText 2052 "选择 ArmTool 快捷方式的位置。"
LangString DesktopText 2052 "桌面快捷方式"
LangString StartText 2052 "开始菜单快捷方式"

!macro customPageAfterChangeDir
Page custom ShowArmToolTasks SaveArmToolTasks

Function ShowArmToolTasks
  !insertmacro MUI_HEADER_TEXT "$(TasksTitle)" "$(TasksText)"
  nsDialogs::Create 1018
  Pop $0
  ${If} $0 == error
    Abort
  ${EndIf}
  ${If} $choicesVisited == ""
    StrCpy $desktopChoice ${BST_UNCHECKED}
    StrCpy $startChoice ${BST_CHECKED}
    ${If} ${FileExists} "$DESKTOP\ArmTool.lnk"
      StrCpy $desktopChoice ${BST_CHECKED}
    ${EndIf}
  ${EndIf}
  ${NSD_CreateCheckbox} 0 8u 100% 14u "$(DesktopText)"
  Pop $desktopBox
  ${NSD_SetState} $desktopBox $desktopChoice
  ${NSD_CreateCheckbox} 0 32u 100% 14u "$(StartText)"
  Pop $startBox
  ${NSD_SetState} $startBox $startChoice
  GetFunctionAddress $0 SaveArmToolTasks
  nsDialogs::OnBack $0
  nsDialogs::Show
FunctionEnd

Function SaveArmToolTasks
  StrCpy $choicesVisited 1
  ${NSD_GetState} $desktopBox $desktopChoice
  ${NSD_GetState} $startBox $startChoice
FunctionEnd

!macroend

!macro ApplyShortcut choice link
  ${If} ${choice} == ${BST_CHECKED}
    CreateShortCut "${link}" "$appExe" "" "$appExe" 0
    WinShell::SetLnkAUMI "${link}" "${APP_ID}"
  ${Else}
    Delete "${link}"
  ${EndIf}
!macroend

!macro customInstall
  ${If} $choicesVisited == 1
    !insertmacro ApplyShortcut $desktopChoice $newDesktopLink
    !insertmacro ApplyShortcut $startChoice $newStartMenuLink
    StrCpy $launchLink "$appExe"
  ${EndIf}
!macroend
!endif
