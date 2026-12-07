# Обновление активного пилота yacht-91 до RP-00.1

Эта процедура рассчитана на уже активный standalone-пилот `aeae08c826491fca602685d4c3939936527c310e` в `/opt/retro-portal`. Для исходного перехода с main используйте [процедуру RP-00](PRODUCTION_PILOT_RP00.md).

Нужны согласованное окно, закрытая запись в библиотеку и **точный путь к снимку активного пилота RP-00** из вывода первого сценария. Сценарий сравнит прежний Compose override со снимком и сверит ID backend, metadata и Nginx. Он проверит целостность установленного EmulatorJS 4.2.3 и потребует, чтобы новый SHA содержал только допустимые изменения относительно активного пилота. Сборка, загрузка образов и загрузка runtime для этого обновления не требуются. Пилотная политика метаданных наследуется из действующего Compose override.

## От root в согласованное окно

Подставьте **согласованный полный SHA из PR #31** и **снимок RP-00**. Скрипт хранится вне checkout, чтобы оставаться доступным после переключения Git.

```bash
set -e
cd /opt/retro-portal
TARGET_SHA='<полный SHA RP-00.1>'
ACTIVE_RP00_BACKUP='/opt/.retro-portal-rp00-pilot/pilot.XXXXXX'
git fetch --no-tags origin refs/pull/31/head
test "$(git rev-parse FETCH_HEAD)" = "$TARGET_SHA"
install -d -m 0700 /root/retro-portal-pilot
umask 077
git show "$TARGET_SHA:scripts/pilot-standalone.sh" \
  > /root/retro-portal-pilot/pilot-rp001.sh
bash /root/retro-portal-pilot/pilot-rp001.sh upgrade "$TARGET_SHA" "$ACTIVE_RP00_BACKUP"
```

Сценарий создаст **новый** снимок перед переключением SHA, запустит сохранённые образы без сборки и проверит `/readyz`, авторизацию backend и Nginx, ID образов и контрольные суммы данных и конфигурации. Ошибка после подтверждения снимка вызовет откат на `aeae08c`.

До возобновления записи проверьте 30/30 в каталоге, вход в Library Manager и запуск типичной Mega Drive игры. На физическом iPhone Safari откройте Tekken 3 и Crash Team Racing через штатный HTTPS-адрес. Проверьте запрограммированный запуск, звук после нажатия «Продолжить игру», паузу, сенсорное управление и полноэкранный режим. Playwright WebKit на Linux не заменяет проверку iPhone Safari.

## Ручной откат

При ошибке ручной проверки передайте **путь к новому снимку из вывода команды upgrade**, а не снимок первого пилота:

```bash
bash /root/retro-portal-pilot/pilot-rp001.sh rollback "$RP001_BACKUP"
```

При восстановлении проверяются прежний SHA, действующий Compose override, образы, данные и исходные ответы liveness и авторизации. Если изменения библиотеки уже возобновились, вновь закройте запись и сохраните новые данные из отведённого checkout перед их переносом. При ошибке отката оставьте окно открытым.
