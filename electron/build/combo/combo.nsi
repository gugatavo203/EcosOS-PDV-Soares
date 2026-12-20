; Instalador combinado - na pratica, um atalho que instala os dois apps do
; PDV Soares de uma vez so. Continuam sendo dois programas separados, cada um
; com seu proprio instalador, atalhos e entrada de desinstalacao no Windows;
; este .exe so embrulha os dois e roda cada um silenciosamente em sequencia.

!define PRODUCT_VERSION "1.2.0"

Name "PDV Soares - Instalador Combinado"
OutFile "PDV Soares - Instalador Combinado ${PRODUCT_VERSION}.exe"
Icon "icon-pdv.ico"
RequestExecutionLevel user
ShowInstDetails show
SilentInstall normal

Page instfiles

Section "Instalar PDV Soares e Painel Administrativo"
  SetOutPath "$TEMP\pdvsoares-combo-install"
  File "PDV Soares Setup ${PRODUCT_VERSION}.exe"
  File "Painel Administrativo Setup ${PRODUCT_VERSION}.exe"

  DetailPrint "Instalando PDV Soares (Caixa)..."
  ExecWait '"$TEMP\pdvsoares-combo-install\PDV Soares Setup ${PRODUCT_VERSION}.exe" /S'

  DetailPrint "Instalando Painel Administrativo..."
  ExecWait '"$TEMP\pdvsoares-combo-install\Painel Administrativo Setup ${PRODUCT_VERSION}.exe" /S'

  Delete "$TEMP\pdvsoares-combo-install\PDV Soares Setup ${PRODUCT_VERSION}.exe"
  Delete "$TEMP\pdvsoares-combo-install\Painel Administrativo Setup ${PRODUCT_VERSION}.exe"
  RMDir "$TEMP\pdvsoares-combo-install"

  DetailPrint "Concluido: PDV Soares e Painel Administrativo instalados."
SectionEnd
