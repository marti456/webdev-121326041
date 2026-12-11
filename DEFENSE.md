# Defence notes

<!-- Exercise 5 writes this, before the defence, while the project is fresh.
     These are your own answers, in your own words. The question bank is on the course
     site under Resources → The defence. The committee will not ask whether an agent
     wrote the code; everyone in the room knows it did, and the course required it.
     It will ask whether the system is yours. -->

## What it does
Study Groups е приложение за студенти да откриват учебни срещи по курс и тема, да се записват в отворена група и да управляват собствените си групи. Потребителят регистрира или влиза в профил, филтрира публичното discovery, създава или отменя група като собственик и може да получи Gemini предложения за съществуващи групи.

Демо: public discovery работи без login; след sign-in студентът създава група, join/leave действа capacity и My Groups показва неговите участия. Сменяме курса/темата и показваме empty/loading/error states.

## The three files I will open

<!-- Pick them now, not on the day. One should show a rule being enforced,
     one should show a boundary between layers, one is yours to choose. -->

1. [src/services/study-groups.js](/workspaces/webdev-121326041/src/services/study-groups.js), защото там са owner, capacity, unique membership и group validation правилата.
2. [src/http/app.js](/workspaces/webdev-121326041/src/http/app.js), защото показва границата HTTP → session/CSRF → service → data и превръща AppError в status code.
3. [mcp-server/server.js](/workspaces/webdev-121326041/mcp-server/server.js), защото показва втория entry point към същите services и правата на MCP потребителя.

## Decisions I can defend

<!-- One paragraph each: what I chose, what I rejected, and what would change my mind.
     "The agent chose it" is not an answer. -->

- Stack: избрах React/Vite, Express, PostgreSQL и Node 22. React прави responsive клиент, Express е thin HTTP boundary, а PostgreSQL пази сесии, потребители, групи и memberships. TypeScript не добавих, защото приложението е малко и React е plain JavaScript.
- Where the rules live: [src/services/study-groups.js](/workspaces/webdev-121326041/src/services/study-groups.js) и [src/services/auth.js](/workspaces/webdev-121326041/src/services/auth.js) държат business rules. Route handlerите не проверяват capacity/owner и data layer-ът е единственото място с SQL.
- Authentication and authorization: Argon2id hash се създава при signup, session идва от express-session cookie, а всяка state-change има CSRF check. Google linking изисква signed-in user, state и nonce и не merge-ва по email.
- The model, and why that one: gemini-2.5-flash получава selected course/topics и public open-group summaries. Изходът е списък от existing group IDs и се валидира в [src/services/recommendations.js](/workspaces/webdev-121326041/src/services/recommendations.js). При timeout/rate/invalid response има deterministic fallback.
- What the MCP server exposes, and what it deliberately does not: expose-ва search_study_groups, get_study_group и list_my_study_groups за същите authorization rules като HTTP. Не добавя tool за SQL или автоматично създаване на групи; всеки tool трябва да мине през service.
- The database shape: users, study_groups, memberships и sessions са отделни relations. UUID group IDs са уникални, memberships имат composite unique key, а open/full/cancelled статусът се пази явно.

## How I know it works
Текущата suite има 45 теста и всички минават: `npm test`. Acceptance criteria са trace-нап към тестови имена за AC-1 до AC-18 в [SPEC.md](/workspaces/webdev-121326041/SPEC.md). Exercise 3 structural check е 18/18. `npm run coverage` измерва service и overall source coverage; gate-ът е 100% service и 80% overall. Ръчно проверих, че owner edit/cancel връща 403 за друг student и че full/leave behavior не създава duplicate rows.

Покритие доказва пътища на изпълнение, не доказва live deployment или всяка browser комбинация. Не е proof за accessibility, real Gemini/Google provider или две concurrent database writes.

## What is wrong with it
1. liveUrl в [course.json](/workspaces/webdev-121326041/course.json) е празен и Exercise 4 UI checklist няма evidence, така че deployment/UI readiness не е завършена.
2. Не е направена live проверка срещу реални Gemini/Google credentials или тест с два concurrent joins на реален PostgreSQL.
3. Defeнce ще е по-силен след partner review; Exercise 5 още чака external peer findings и test-first commits.

## The thing in this repository I did not write and cannot explain

Express session/store интеграцията в [src/http/app.js](/workspaces/webdev-121326041/src/http/app.js) беше до голяма степен написана от agent. Ще мога да обясня cookie, session regeneration и CSRF поведения, но преди защитата ще прочета ред по ред `connect-pg-simple` setup-а и ще проверя защо resave/saveUninitialized и cookie flags са избрани точно така.
