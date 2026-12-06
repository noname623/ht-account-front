# ht-account-front

Кадровый кабинет на React и Vite.

## Локальный запуск

Из каталога фронтенда выполните:

```sh
npm ci
npm run dev
```

Откройте [http://localhost:5173](http://localhost:5173). Запросы к `/rest` проксируются на `http://localhost:9001`. Если существующий Jmix доступен по другому адресу, задайте `JMIX_PROXY_TARGET` в окружении Vite или в `.env.local`.

## Вход

Откройте приложение и войдите по имени пользователя и паролю на странице Jmix. При запуске через Compose браузер использует публичный клиент `hr-spa` с Authorization Code и PKCE. Для корпоративного провайдера задайте `authority` и `client_id` в `public/auth-config.json`. Адрес возврата для фронтенда — `/auth/callback` на том же origin. Разделы открываются согласно ролям пользователя в Jmix.

## Сборка

```sh
npm run build
npm run preview
```

Vite сохраняет сборку в `dist/`. Nginx из Dockerfile фронтенда проксирует `/rest/` на `backend:9001`.
