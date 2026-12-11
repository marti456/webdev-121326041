# Рецензия на github.com/stodorichkov/webdev-121326036

Прегледан commit: 3eaee0d

| ID | Находка | Тежест | Място | Източник | Преценка | Доказателство |
|---|---|---|---|---|---|---|
| R1 | Docker образът не стартира като потребител `node`, защото source файловете са недостъпни след `COPY` | висока | `Dockerfile:10-16`, `src/server.js:1` | преглед Б, ръчен Docker тест | потвърдена | В свежо копие на commit 3eaee0d стартираха `docker build -t peer-review-app .` и `docker run --rm --entrypoint sh peer-review-app -c 'id; stat -c "%a %n" /app/src /app/src/server.js; cat /app/src/server.js >/dev/null'`. Изходът е `uid=1000(node)` и `stat/cat: Permission denied` за `/app/src/server.js`. Dockerfile копира файловете и след това сменя потребителя на `node`, но не прави приложението readable чрез `COPY --chown=node:node` или отделно chmod. |
| R2 | Примерният deploy включва автоматично публични demo акаунти с парола `password123` при `SEED_DEMO=true` | средна | `.env.example:22-23`, `src/data/seed.js:1-12`, `READINESS.md:76` | ръчен security преглед | потвърдена | `.env.example` задава `SEED_DEMO=true`, а `src/data/seed.js` създава `alice@example.com` и `bob@example.com` с публичната парола `password123`. Ако тази настройка остане включена в публична база, всеки познаващ документацията може да влезе като demo потребител. Това трябва да бъде изключено или demo паролата да идва от secret. |
| R3 | Регистрирането и влизането нямат rate limit | средна | `src/http/app.js:44-53`, `src/services/auth.js:28-43`, `READINESS.md:45` | преглед А, ръчен преглед | потвърдена | `POST /api/auth/signup` и `POST /api/auth/signin` нямат ограничение за брой заявки в route handler-а или service-а. Един клиент може да прави произволно много опити в 7-дневния cookie период; проверената реализация има само валидация на парола и account lookup. Това е възпроизведимо чрез повтарящи се curl заявки към `/api/auth/signin`, макар че няма value в самия IP/account. |
| R4 | Целият UI checklist е отметнат като не проверен и няма browser evidence за четирите состояния или accessibility | средна | `docs/UI.md:1-48`, `READINESS.md:96-103` | ръчен UI преглед | потвърдена | В `docs/UI.md` всички 16 checkbox-а са `- [ ]`, а `READINESS.md` явно пише, че четирите states са проверени само чрез четене на код и не са проверени в браузър. Това оставя responsive layout, keyboard flow, contrast, labels и touch targets без доказателство. |
| R5 | Cross-account редакция на събитие вече е защитена от ownership check | висока | `src/services/events.js:31-43`, `src/http/app.js:69-71` | ръчен authorization преглед | фалшив положителен | Локално стартирани са Alice и Bob с два cookie сета и беше изпратен `PUT /api/events/1` като Bob върху събитие на Alice. Резултатът беше `403 {"error":"Only organizers of Chess Club can edit its events"}`. Кодът проверява `events.roleIn(club.id, user.id)` преди update, затова заявката е отказана и данните остават непроменени. |
| R6 | Моделният fallback и ограничението на 8 секунди са реализирани без да се доверяват фактите на Gemini | средна | `src/services/suggestions.js:22-54`, `src/providers/gemini.js:3-33` | преглед А, ръчен model преглед | фалшив положителен | В кода липсва реален Gemini ключ, но `suggest()` връща fallback при `model === null`, timeout, network error, празен или твърде дълъг отговор. Фактическите данни идват от cleanEvent/form; prompt съдържа title, start, place и organizer notes, не име или e-mail. Тестовете покриват 429, timeout и malformed answer. |
| R7 | MCP инструментите преминават през shared services и не пишат SQL директно | висока | `mcp-server/server.js:20-92`, `src/services/registrations.js:18-44` | преглед Б, MCP ръчен преглед | фалшив положителен | Всички project tools извикват `eventService`/`registrationService` с потребителя от `MCP_TOKEN`; MCP файлът няма SQL заявки. `list_event_registrations` използва същата organizer проверка като HTTP, а `register_for_event` показва същото capacity/club/start-time правило. |

## Точност по прегледи

- Преглед А, independent agent/security review: agentът не откри confirmable security vulnerability в разликата и изрично върна „No security vulnerabilities found“. Ръчното му използване покри един model данни/path; от него реално потвърден бе R6 като фалшив положителен.
- Преглед Б, MCP/authorization/UI ръчен pass: 3 от 4 групи бяха потвърдени като основани, но R5 и R7 се оказаха фалшиви положителни след direct curl/code evidence; R1-R4 са потвърдени находки.
- Общата precision: 4 потвърдени находки от 7 общо записани реда (57%), без да се броят находките за отрицателни проверки като implementation risk.

## Потвърдени проблеми, които никой agent не откри

- R1: нито автоматичният security review, нито тестовете откриха, че Docker образът спира при стартиране като `node` заради недостъпните `/app/src` файлове. Установено е чрез Docker build/run и точния `stat/cat` тест, след което приложението не достига `/health`.
- R4: тестовете показват 86/86, но никой agent не откри липсата на browser evidence; всички UI items в `docs/UI.md` остават unchecked и `READINESS.md` посочва browser check като „Not checked yet“.

## Отговори на рецензията за моя проект

Чака се рецензията на партньора за моя проект. След като бъде публикувана в repo-то му, всяка находка ще бъде възпроизведена тук или оспорена с конкретен тест/code evidence, а потвърдените находки ще бъдат поправени test-first с commit-и `test(Rn)` и `fix(Rn)`.
