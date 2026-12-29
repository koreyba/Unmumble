# Unmumble · Google Play Data safety

Пакет `online.unmumble.app`. Срез кода от 29 декабря 2026 года. Это проект ответов для владельца Play Console. Звёздочка означает, что ответ зависит от проверки поставщика, настроек или финальной сборки. Не отправлять анкету со звёздочками без проверки.

## Ввод в Play Console

Открыть **Policy and programs → App content → Data safety**. [Инструкция Google](https://support.google.com/googleplay/android-developer/answer/10787469?hl=en) охватывает закрытое тестирование, все активные версии пакета, встроенный WebView, библиотеки и передачу через сервер. Включить актуальный интерфейс OTA и отдельное окно перевода. Сайт вне приложения и расширение Chrome сами по себе в эту декларацию не входят.

| Поле | Рекомендуемый ответ | Основание |
| --- | --- | --- |
| Сбор или передача | **Yes** | Даже гость запрашивает сетевые ресурсы и обновления. |
| Шифрование при передаче | **Yes*** | [Production URLs](../src/targets.js), [AndroidManifest](../native/android/AndroidManifest.xml), [сетевой клиент](../native/android/AccountApi.java) и [OTA](../src/updates.js) используют HTTPS, cleartext запрещён. Проверить вложенные проигрыватели и цепочки перенаправлений в релизе. |
| Создание аккаунта | **OAuth** | Google через Cloudflare Access в браузере, создание пользователя при входе. [Авторизация](../../lib/access-session.ts), [регистрация](../../lib/auth.ts), [возврат в приложение](../../worker/mobile-login.ts). [Демокод](../../worker/demo-access.ts) открывает общий тестовый профиль, пользователи не регистрируются по паролю. |
| Удаление аккаунта и данных | **Yes**, `https://unmumble.online/delete-account` | [Settings](../../app/components/account-safety.tsx) → Delete account. [Та же публичная страница](../../app/delete-account/page.tsx) работает без приложения. Для подтверждения нужен вход. |
| Удаление части данных без удаления профиля | **Yes***, `https://unmumble.online/privacy#deletion` | Карточки, видео, чаты и ключ DeepL можно удалить отдельно. Дополнительные запросы принимаются по электронной почте. Проверить весь путь и доступность контакта. Не выбирать автоматическое удаление всех данных за 90 дней. |
| Независимая проверка безопасности | Не заявлять | Подтверждённого отчёта о независимой проверке нет. |
| Privacy policy | `https://unmumble.online/privacy` | [Опубликованный текст после деплоя](../../app/privacy/page.tsx), [условия](../../app/terms/page.tsx). Владелец контакта `koreybadenis@gmail.com` должен обслуживать запросы. |

[Правила удаления](https://support.google.com/googleplay/android-developer/answer/13327111?hl=en) и [пользовательских данных](https://support.google.com/googleplay/android-developer/answer/10144311?hl=en) требуют доступных ссылок, действующего механизма удаления и достоверного описания хранения. Проверить без входа по HTTPS из регионов распространения, без PDF, платного доступа и редиректа на Cloudflare Access. Ссылки должны открываться и из установленного приложения.

## Матрица типов данных

Каждую строку отмечать в своей категории. **С** означает Collected, данные покидают устройство. **П** означает Shared, доступ получает независимая третья сторона. Обработка только на устройстве исключается. Передача исполнителю, который работает строго по поручению разработчика, может исключаться из Shared. То же возможно при конкретном ожидаемом действии пользователя или информированном согласии по [критериям Google](https://support.google.com/googleplay/android-developer/answer/10787469?hl=en). Само наличие ссылки на политику такого исключения не даёт.

**Ephemeral** указывать только для обработки исключительно в оперативной памяти в пределах запроса. Для каждого типа учитывать все ветки, включая журналы, сохранения и внешние сервисы. **Optional** допустим, только если каждый пользователь может отказаться от сбора данного типа. Гостевой режим позволяет пропустить регистрацию и облачную синхронизацию.

| Категория → тип | С | П | Ephemeral | Выбор | Цели сбора | Цели передачи |
| --- | --- | --- | --- | --- | --- | --- |
| Personal info → Name | Да | Нет¹ | Нет | Optional | Account management | — |
| Personal info → Email address | Да | Нет¹ | Нет | Optional | Account management | — |
| Personal info → User IDs | Да | Нет¹ | Нет | Optional | Account management, App functionality, Fraud prevention, security, and compliance | — |
| Personal info → Other info | Да* | Да²* | Нет | Optional | App functionality, Personalization | App functionality |
| Location → Approximate location | Да³* | Да³* | Нет* | Required* | Fraud prevention, security, and compliance | Advertising or marketing*, Analytics* |
| Audio files → Voice or sound recordings | Да | Проверить¹* | Проверить* | Optional | App functionality | App functionality* |
| Messages → Other in-app messages | Да | Да²* | Нет | Optional | App functionality, Fraud prevention, security, and compliance | App functionality |
| App activity → App interactions | Да | Да³* | Нет | Required | App functionality, Analytics | App functionality, Analytics*, Advertising or marketing* |
| App activity → In-app search history | Да | Да³* | Нет* | Optional* | App functionality | App functionality |
| App activity → Other user-generated content | Да | Да²* | Нет | Optional | App functionality, Personalization | App functionality |
| App activity → Other actions | Да | Да²* | Нет | Optional | App functionality, Personalization, Fraud prevention, security, and compliance | App functionality |
| App info and performance → Diagnostics | Да* | Да³* | Нет* | Required* | Analytics, App functionality | Analytics* |
| Device or other IDs → Device or other IDs | Да | Да³* | Нет* | Required | App functionality | App functionality, Analytics*, Advertising or marketing* |

1. [Cloudflare](https://www.cloudflare.com/privacypolicy/) обслуживает приложение. Предварительно применено исключение для инфраструктуры по поручению и ожидаемого входа Google. Сверить договор и фактические поля получателей, включая внешние подключения MCP. Присутствие ID пользователя в собственной БД само по себе не означает передачу Google или модели.
2. Указана передача по умолчанию до проверки [условий DeepL](https://www.deepl.com/en/privacy), [OpenRouter](https://openrouter.ai/privacy), фактического провайдера модели и выбранного MCP-клиента. Если все получатели типа подпадают под исключение, снять Shared и цели передачи. Личные настройки языка, часовой пояс и персональный API-ключ отнесены к Other info консервативно. У Google нет отдельного типа для ключа DeepL.
3. Подтвердить по реальной сессии YouGlish, YouTube, Tatoeba и Cloudflare. Обязателен учёт геолокации, **если она выводится из IP**. [Cloudflare предоставляет геоданные на границе сети](https://developers.cloudflare.com/workers/runtime-apis/request/), а [Google описывает обработку местоположения, идентификаторов и рекламы](https://policies.google.com/privacy). Это ещё не доказательство конкретных полей, сроков и целей внутри проигрывателя. Если тип или цель не подтверждается, снять соответствующую отметку. При автоматической отправке поисковой фразы до выбора пользователя изменить Optional на Required. Если данные используются в рекламе или аналитике, учитывать эти цели и в Collected для соответствующего получателя.

## Как воспроизвести и где проверить

| Сценарий | Данные и обработчики | Доказательства |
| --- | --- | --- |
| Запустить как гость, открыть карточки | Гостевые карточки и повторы локальны. Сетевые запросы видны Cloudflare, включая IP, время, URL, браузер, ошибки и задержки. В production включены Workers Logs и выборочная трассировка. Проверить, какие поля попадают в журналы. | [Гостевая библиотека](../../lib/guest-library.ts), [настройки Worker](../../wrangler.production.jsonc) |
| Проверить обновление и скачать новую версию интерфейса | Запрос `latest.json` и загрузка ZIP различаются. При загрузке плагин передаёт серверу Unmumble случайный ID установки в `X-Capawesome-Device-Id` и сведения о платформе и версии плагина. Это не Android Advertising ID. | [Запуск](../src/runtime.js), [загрузка](../src/updates.js), [зависимости](../package.json). В исходниках установленного плагина проверить `LiveUpdate.java` и `LiveUpdateHttpClient.buildRequestWithDeviceId`. |
| Войти через Google, изменить настройки | ID, email, доступное имя, язык, параметры обучения и сессия. Сервер хранит хеш токена сессии, Android защищает его ключом Android Keystore. Для ограничений частоты AI используется производный идентификатор. | [D1](../../db/schema.ts), [сессии](../../lib/app-session.ts), [Android](../native/android/DeviceSession.java), [ограничения](../../lib/ai-chat/rate-limit.ts) |
| Добавить или удалить свой DeepL API key | Ключ хранится на сервере в зашифрованном виде и служит для авторизации DeepL. Локальный ключ расширения Chrome имеет другой путь. | [Интеграции](../../app/api/integrations/route.ts), [шифрование](../../lib/integration-secrets.ts), [клиент DeepL](../../lib/deepl.ts) |
| Выбрать текст в Android или поделиться текстом | `PROCESS_TEXT` и `SEND` принимают `text/plain`. Выделение уходит в Unmumble и DeepL. В тренажёре возможен контекст субтитров. Для авторизованного пользователя проверка дубликата отправляет текст и вариант перевода до сохранения. Сохранение создаёт карточку. | [Окно](../src/selection.js), [API](../../app/api/translate/route.ts), [проверка дубликата](../../app/api/phrases/lookup/route.ts), [сохранение](../../app/api/phrases/route.ts) |
| Найти фразу, проиграть пример, сохранить видео | Фраза и акцент для YouGlish, фраза и ID записи для Tatoeba, запросы видео и обложек YouTube. В аккаунте хранятся примеры, подписи, ID видео, позиция, события практики и прогресс. Параметры запроса могут попасть в URL и логи. | [Тренажёр](../../public/trainer.html), [Tatoeba](../../app/api/tatoeba/route.ts), [YouTube](../../lib/youtube-player.ts), [видео](../../app/api/videos/route.ts), [D1](../../db/schema.ts) |
| Надиктовать черновик | По разрешению пользователя микрофон записывает до 30 секунд. При остановке или по таймеру приложение передаёт запись через Worker в Cloudflare Workers AI. Отмена во время записи удаляет её до отправки. Приложение не сохраняет аудио. До удаления аккаунта хранятся месяц, длительность и тариф обработки, а для отправленных сообщений с диктовкой также месяц отправки и число символов. Проверить обработку Cloudflare и журналы перед заполнением Shared и Ephemeral. | [Запись](../../lib/dictation/recorder.ts), [распознавание](../../app/api/ai/dictation/route.ts), [учёт](../../lib/dictation/usage.ts), [разрешение](../native/android/AndroidManifest.xml). |
| Отправить сообщение AI, применить действие | OpenRouter и провайдер модели DeepSeek получают запрос, историю, язык, учебный контекст и результаты инструментов. `data_collection: "deny"` и `zdr: true` ограничивают маршрутизацию. В D1 остаются диалог, действия, модель, расход и ошибки. | [Сервис](../../lib/ai-chat/service.ts), [маршрутизация](../../lib/ai-chat/runtime.ts), [хранилище](../../lib/ai-chat/repository.ts), [определение ZDR](https://openrouter.ai/docs/guides/features/zdr) |
| Пожаловаться на ответ и удалить чат | В D1 сохраняются ссылка по ID, служебная категория и время. Копии текста и отправки в Telegram для такой жалобы нет. Отметка удаляется вместе с чатом или профилем. | [Форма](../../app/components/report-reply.tsx), [обработчик](../../lib/ai-chat/reports.ts), [удаление чата](../../lib/ai-chat/repository.ts) |
| Подключить внешнего помощника | Доступ отдельного клиента к словарю и практике по OAuth. Сохранённые примеры требуют дополнительного разрешения. Проверить только доступные из Android сценарии и передачу данных приложения через сервер. | [Разрешения](../../lib/mcp/oauth.ts), [инструменты](../../lib/mcp/server.ts) |
| Сравнить сайт и Android | Веб-виджет принимает категорию, текст, путь и запрос, браузер, необязательный снимок экрана. Возможна пересылка в Telegram. Скрипт удалён из мобильного тренажёра. Если появится в WebView, добавить проверку Photos, Other user-generated content и получателя. | [Виджет](../../public/feedback-widget.js), [Telegram](../../lib/feedback/telegram.ts), [мобильная сборка](../scripts/build.mjs), [HTML](../index.html) |

## Что не отмечать по текущему коду

| Типы | Основание |
| --- | --- |
| Precise location, Address, Phone number, Race and ethnicity, Political or religious beliefs, Sexual orientation | Нет запроса этих данных для функций приложения. Отдельно проверяется приблизительная геолокация. |
| Financial info, Health and fitness, Calendar, Contacts, Installed apps | Нет платежей, чтения медицинских данных, календаря, контактов и списка программ. |
| Emails, SMS or MMS | Email для входа относится к личным данным. Нет чтения почтового ящика или SMS. |
| Photos and videos, Files and docs | Сохранение ссылок и проигрывание не загружают видео или документы с устройства. |
| Web browsing | Нет сбора произвольной истории браузера. Поиск внутри приложения учитывается отдельно. |
| Crash logs, Other app performance data | Специального SDK отправки падений нет. Проверить телеметрию WebView и медиавиджетов. Ошибки и задержки учтены в Diagnostics, если это диагностика приложения. |

## Хранение и удаление

[Сервер](../../worker/delete-account.ts) проверяет текущую сессию и подтверждение, отзывает доступ MCP, удаляет приватные карточки, жалобы и профиль с зависимыми данными в D1. [Локальная очистка](../../lib/clear-account-storage.ts) действует на текущем устройстве. Гостевые записи, другой профиль и общая библиотека не удаляются. Удаление приложения не удаляет аккаунт. Сессии действуют до 30 дней, одноразовый код входа — до двух минут. Это не срок хранения всех данных.

Обратная связь с сайта без ID аккаунта, журналы, резервные копии и уже переданные внешним поставщикам данные живут отдельно. [D1 Time Travel](https://developers.cloudflare.com/d1/platform/limits/) допускает восстановление за 7 дней на Free и 30 дней на Paid. Проверить тариф, [Workers Logs](https://developers.cloudflare.com/workers/observability/logs/workers-logs/), [трассировки](https://developers.cloudflare.com/workers/observability/traces/), отдельные экспорты и удаление обращений из Telegram. Не обещать очистку у всех поставщиков в момент удаления аккаунта.

## Перед подтверждением владельцем

- [ ] Сверить имя разработчика, контакт поддержки, ответственного за данные, применимые реквизиты и регионы. Подтвердить сроки хранения обращений, обработку запросов и доступность ссылок после деплоя.
- [ ] На подписанном релизе из AAB и текущей OTA проверить объединённый манифест, HTTPS и получателей на чистой установке, после отказа от согласия и при использовании каждой функции выше. Сравнить с другими активными сборками. Не сохранять токены, ключи, содержимое личных сообщений или необработанные сетевые журналы в репозитории.
- [ ] Для каждой звёздочки сопоставить реальный трафик, назначение полей, договоры поставщиков, отказ, журналы и сроки. Проверить отдельные согласия на перевод, AI и медиасервисы, включая [правила YouTube](https://developers.google.com/youtube/terms/developer-policies). Заявление в Play не заменяет раскрытие внутри приложения.
- [ ] Отдельно заполнить [Ads](https://support.google.com/googleplay/android-developer/answer/9859455?hl=en). Если в проигрывателе показываются объявления, выбрать **Yes**, даже если разработчик не получает доход. Отсутствие разрешения `AD_ID` не подтверждает отсутствие рекламы.
- [ ] Повторить удаление тестового профиля в приложении и с сайта. Проверить отказ старой сессии, недоступность прежних данных после повторного входа и сохранность другого профиля. Убедиться, что для модерации снова доступен демопрофиль.
- [ ] Сверить предварительный просмотр анкеты с [политикой](../../app/privacy/page.tsx). При изменениях OTA, SDK, модели, серверных обработчиков или рекламы обновлять декларацию до распространения новой практики обработки.
