# Forma Studio — швидкий старт

Усі команди виконуються з папки `FormaStudio` у PowerShell. Детальніше — у `docs/deploy.md`.

## Перший запуск на новому комп'ютері

Потрібен Python 3.13.

```powershell
py -3.13 -m venv .venv
.venv\Scripts\python.exe -m pip install -r requirements.txt
.venv\Scripts\python.exe manage.py init-db
```

## На цьому комп'ютері (за замовчуванням)

Двічі клацніть `start.bat` або виконайте:

```powershell
.venv\Scripts\python.exe scripts\serve.py
```

Сайт: **http://127.0.0.1:8000/**. Сервер прив'язаний лише до `127.0.0.1`, тож інші пристрої в мережі підключитися не можуть.

Зупинка: Ctrl+C або закрити вікно.

Інший порт задається перед запуском: `$env:FORMA_SERVE_PORT = "8001"`.

Для розробки є також вбудований сервер Flask: `.venv\Scripts\python.exe run.py` → http://127.0.0.1:5001/ (теж лише локально).

## З телефона (лише коли потрібно)

1. Запустіть сервер із явним прапорцем `--lan`:

   ```powershell
   .venv\Scripts\python.exe scripts\serve.py --lan
   ```

2. У вікні з'явиться посилання, наприклад `http://192.168.x.x:8000/`. Відкрийте його на телефоні в тій самій мережі Wi-Fi.
3. Після перегляду зупиніть сервер (Ctrl+C) і запускайте знову звичайним способом, лише локально.

Роутер не налаштовується, з інтернету сайт не відкривається. Вузьке правило брандмауера, якщо воно потрібне, додає `scripts\lan_firewall.ps1` (опис — у самому файлі).

## Резервна копія бази

```powershell
.venv\Scripts\python.exe manage.py backup "..\backups\forma-$(Get-Date -Format yyyy-MM-dd).sqlite3"
```

Копію можна робити, не зупиняючи сайт. Команда перевіряє копію і ніколи не перезаписує наявний файл.

## Відновлення з копії

1. Зупиніть сервер (Ctrl+C).
2. Виконайте:

   ```powershell
   .venv\Scripts\python.exe manage.py restore "..\backups\FormaStudio-2026-11-26-working-version\forma-2026-11-26.sqlite3"
   ```

   Поточна база перед відновленням зберігається поруч як `instance\forma.before-restore-<час>.sqlite3`.
3. Запустіть сервер знову.

Перевірка вмісту бази: `.venv\Scripts\python.exe manage.py stats`.

## Відновлення сцен Blender

Розпакуйте `FormaStudio-2026-11-26-blender-sources.zip` у папку `FormaStudio`. Сцени повернуться в `artifacts\blender\`, скрипти — у `tools\blender\`. `MANIFEST.txt` в архіві містить SHA-256 кожного файлу.

## Повернення до зафіксованої версії коду

```powershell
git log --oneline
git checkout -- .
```

Друга команда скасовує незакомічені зміни у відстежуваних файлах.
