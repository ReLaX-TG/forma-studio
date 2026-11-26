# Тестова публікація: вибір хостингу та кроки

Умови перевірено 25.11.2026 на офіційних сторінках (посилання нижче). Ціни й ліміти можуть змінитися: перед реєстрацією звірте їх ще раз.

## Вимоги проєкту

- Python 3.13 і Flask: працює будь-який WSGI-хостинг, Docker не потрібен.
- SQLite — один файл. Потрібен **постійний диск**, який не очищується після перезапуску чи оновлення, і **один сервер**.
- ~30 МБ коду і статики, база — кілька МБ.

## Порівняння

| | PythonAnywhere Beginner | PythonAnywhere Developer | Render Free | Fly.io |
|---|---|---|---|---|
| Ціна | $0 | **$10 / міс** | $0 | оплата за використання; з карткою $5 використання на місяць безкоштовно |
| Постійний диск | **так**, 512 MiB | **так**, 5 GB | **ні**: файли зникають після перезапуску | так, том $0.15 / GB / міс |
| HTTPS | так, `ім'я.pythonanywhere.com` | так, також на власному домені | так | так |
| Власний домен | ні | так | так | так |
| Обмеження | 1 сайт, 1 робочий процес; сайт зупиняється через 1 місяць без продовження; низька пропускна здатність; 100 CPU-с/добу (на роботу сайту не поширюється); немає запланованих задач | 1 сайт; 5 000 CPU-с/добу; середня пропускна здатність; до 20 запланованих задач (щоденні копії) | засинає після 15 хв без відвідувачів | потрібні Docker і CLI, картка обов'язкова |
| Підходить для SQLite | так | так | **ні** | так, але складніше |

**Рекомендація:**
- **безкоштовно:** PythonAnywhere Beginner;
- **платно:** PythonAnywhere Developer ($10/міс).

Кроки для обох тарифів однакові, а перехід із безкоштовного на платний не потребує повторного розгортання. Render Free не підходить: SQLite там втрачається. Fly.io дешевший за використання ($2.19/міс найменша машина плюс том), але потребує Docker, CLI і картки. Для цього проєкту це зайва складність.

### Джерела
- PythonAnywhere: [Free Accounts Features](https://help.pythonanywhere.com/pages/FreeAccountsFeatures/), [Plans and pricing](https://www.pythonanywhere.com/pricing/), [зміни безкоштовних акаунтів з січня 2026](https://blog.pythonanywhere.com/221/), [What are CPU seconds](https://help.pythonanywhere.com/pages/WhatAreCPUSeconds/), [Flask](https://help.pythonanywhere.com/pages/Flask/), [Forcing HTTPS](https://help.pythonanywhere.com/pages/ForcingHTTPS/)
- Render: [Deploy for Free](https://render.com/docs/free), [Persistent Disks](https://render.com/docs/disks)
- Fly.io: [Free plan](https://docs.fly.io/about/free-plan), [Pricing](https://docs.fly.io/about/pricing)

**Не підтверджено офіційними сторінками:**
- точний обсяг «низької» пропускної здатності безкоштовного тарифу;
- ліміт розміру файлу, який можна завантажити через вкладку Files.

Наш архів має 22 МБ.

## Кроки публікації на PythonAnywhere

Позначення: `USER` — ваше ім'я користувача PythonAnywhere.

### 0. Підготовка на своєму комп'ютері

```bat
.venv\Scripts\python.exe tools\build_package.py
```

Результат: `dist\forma-studio.zip`. Локальну базу (`instance\`) не завантажувати.

### 1. Акаунт (робите ви)

1. Зареєструйтеся на https://www.pythonanywhere.com (тариф Beginner). Ім'я користувача стане адресою сайту: `USER.pythonanywhere.com`.
2. Підтвердьте email.

### 2. Завантаження пакета

На вкладці **Files** завантажте `forma-studio.zip` у домашню папку `/home/USER/`.

### 3. Встановлення (Bash-консоль)

На вкладці **Consoles** відкрийте **Bash**:

```bash
cd ~
unzip -q forma-studio.zip
mkvirtualenv --python=/usr/bin/python3.13 forma
pip install -r ~/forma-studio/requirements.txt
mkdir -p ~/forma-data ~/forma-backups
cd ~/forma-studio
FORMA_DATABASE=~/forma-data/forma.sqlite3 python manage.py init-db
```

Очікуваний результат останньої команди:

```
Catalogue ready: 18 product(s), 316 active option(s), 0 order(s).
```

### 4. Вебзастосунок

На вкладці **Web**:
1. **Add a new web app** → домен `USER.pythonanywhere.com` → **Manual configuration** → **Python 3.13**.
2. **Source code** і **Working directory**: `/home/USER/forma-studio`.
3. **Virtualenv**: `forma` (розгорнеться в `/home/USER/.virtualenvs/forma`).
4. **WSGI configuration file**: відкрийте посилання і замініть весь вміст текстом із `deploy/pythonanywhere_wsgi.py`. У трьох місцях замініть `YOURUSERNAME` на своє ім'я користувача.
5. **Static files**: URL `/static/` → Directory `/home/USER/forma-studio/static`.

   Безкоштовний тариф обробляє один запит за раз, тож моделі й текстури має віддавати сервер PythonAnywhere, а не Flask.
6. **Force HTTPS**: увімкнути.
7. Натисніть **Reload**.

### 5. Перевірка після запуску

1. Відкрийте `https://USER.pythonanywhere.com`. Головна, каталог і будь-який конфігуратор мають працювати, 3D-модель — завантажуватися.
2. Додайте товар у кошик і перейдіть до оформлення. Має бути видно «Test checkout — fictional buyer», без полів введення. Оформіть замовлення: з'явиться номер FS-…
3. На вкладці **Web** відкрийте **Error log**. У ньому має бути рядок `Forma Studio started: … checkout=test noindex=True dev_tools=False` і жодних `ERROR`.
4. У Bash:

   ```bash
   curl -sI https://USER.pythonanywhere.com/ | grep -i -E "x-robots|content-security"
   curl -s -o /dev/null -w "%{http_code}\n" https://USER.pythonanywhere.com/dev/tests/unit.html
   ```

   Очікувано: `x-robots-tag: noindex, nofollow`, CSP, а для `/dev/` — `404`.

### 6. Обслуговування

- **Безкоштовний тариф зупиняє сайт через місяць.** Раз на місяць натискайте на вкладці **Web** кнопку продовження. Файли й база не видаляються.
- **Резервна копія:**

  ```bash
  cd ~/forma-studio && workon forma
  FORMA_DATABASE=~/forma-data/forma.sqlite3 python manage.py backup ~/forma-backups/forma-$(date +%F).sqlite3
  ```

  Потім завантажте файл із вкладки **Files** на свій комп'ютер. На Developer ту саму команду можна додати як щоденну задачу (**Tasks**).
- **Відновлення:**
  1. **Web** → **Disable**.
  2. `FORMA_DATABASE=~/forma-data/forma.sqlite3 python manage.py restore ~/forma-backups/<файл>`.
  3. **Enable** і **Reload**.
- **Оновлення коду:**
  1. Зробіть копію бази.
  2. `mv ~/forma-studio ~/forma-studio-old && unzip -q forma-studio.zip`.
  3. Якщо змінився `requirements.txt`: `pip install -r ~/forma-studio/requirements.txt`.
  4. Натисніть **Reload**.

  База в `~/forma-data` не змінюється. Відкат — повернути стару папку і знову натиснути **Reload**.
- **Очищення демозамовлень:** `python manage.py purge-orders 30`.

### Особливості

- Файли з `/static/` віддає сервер PythonAnywhere, а не Flask, тому заголовки застосунку (CSP, `X-Robots-Tag`) стоять лише на сторінках і API. Для статичних файлів це не критично. Сторінки, з яких на них посилаються, мають `noindex`.
- Власний домен доступний лише на платному тарифі.
