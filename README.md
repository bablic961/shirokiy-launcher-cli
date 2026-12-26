# Shirokiy Launcher CLI (`shirokiy-mc`)

Интерактивный терминальный лаунчер Minecraft с полным набором функций десктопной версии Shirokiy Launcher — работает в любом терминале Windows, Linux и macOS.

## Установка одной командой

### Windows (PowerShell)
Работает даже без установленного Node.js (при необходимости автоматически скачает портативный Node.js LTS):

```powershell
irm https://raw.githubusercontent.com/bablic961/shirokiy-launcher-cli/main/install.ps1 | iex
```

### Linux / macOS
```bash
curl -fsSL https://raw.githubusercontent.com/bablic961/shirokiy-launcher-cli/main/install.sh | sh
```

### Любая ОС через npm / npx (Node.js >= 18)
```bash
npm i -g github:bablic961/shirokiy-launcher-cli
```
Или запуск без установки:
```bash
npx github:bablic961/shirokiy-launcher-cli
```

> Команда называется **`shirokiy-mc`** (или алиас **`shirokiy-launcher`**), чтобы не конфликтовать с музыкальным CLI `shirokiy` (`bablic961/shirokiy-cli`).

## Возможности

- **Интерактивное TUI-меню** со стрелками (`↑`/`↓`, `W`/`S`, `1`–`9`, `Enter`, `Esc`/`Q`) и текстовый REPL-режим (`--repl`)
- **Ядро Minecraft:** Vanilla, Fabric, NeoForge, Forge, Quilt, авто-установка Portable Temurin Java (8 / 17 / 21 / 25) с проверкой SHA-256
- **Rust-клиенты и Bedrock:** авто-скачивание и запуск Horizon / Pomme (Rust), помощник миграции **Java → Rust** (миры, ресурспаки, шейдеры, аудит модов) и запуск Bedrock Edition с проверкой лицензии
- **Каталог Modrinth и CurseForge:** поиск, установка модов с рекурсивными зависимостями, проверка недостающих зависимостей, импорт `.mrpack`, CurseForge `.zip` и **Prism/MultiMC `.zip`**
- **Shirokiy Auto-Heal & Auto-Bisect:** детерминированный анализ JAR/Mixin/крашей (0 МБ ОЗУ во время игры) и бинарный поиск конфликтного мода
- **Time Machine:** снимки конфигов/модов/миров, diff и откат в один клик
- **Co-op / P2P:** создание комнат `SHIROKIY-XXXX`, проверка совместимости модов и подключение к друзьям
- **Аккаунты и скины:** Offline, Ely.by / authlib-injector и локальный сервер скинов (Microsoft OAuth использует сессию, созданную в десктопном Shirokiy Launcher)

## Быстрый старт

```bash
shirokiy-mc                   # Открыть интерактивное меню (TUI)
shirokiy-mc --repl            # Текстовый режим слэш-команд
shirokiy-mc ls                # Список сборок
shirokiy-mc play 1            # Запустить первую сборку
shirokiy-mc rust              # Доступные релизы Horizon и Pomme (Rust)
shirokiy-mc health 1          # Проверка модов (Auto-Heal)
shirokiy-mc --help            # Все команды
```
