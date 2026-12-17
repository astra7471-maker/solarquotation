; 프로그램을 지울 때만 AI 연결 등록을 뺀다. 업데이트와 덮어 설치에서는 그대로 둔다.
; 등록은 사용자가 프로그램의 ‘AI 연결’에서 켤 때만 한다(설치 프로그램은 등록하지 않는다).
!macro customUnInstall
  ${IfNot} ${isUpdated}
    Push $0
    System::Call 'Kernel32::SetEnvironmentVariable(t "ELECTRON_RUN_AS_NODE", t "1") i.r0'
    ${If} $0 != 0
      ExecWait '"$INSTDIR\${APP_EXECUTABLE_FILENAME}" "$INSTDIR\resources\app.asar\connect.cjs" remove' $0
      System::Call 'Kernel32::SetEnvironmentVariable(t "ELECTRON_RUN_AS_NODE", p 0)'
    ${EndIf}
    Pop $0
  ${EndIf}
!macroend
