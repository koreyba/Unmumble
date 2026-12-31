# Unmumble · закрытый тест в Google Play

Для выпуска `online.unmumble.app` слейте [PR с версией](README.md#native-versions) от Release Please. После проверок GitHub Actions прикрепит подписанный AAB к черновику GitHub Release и один раз загрузит этот файл в Google Play. Оба закрытых трека получат один номер сборки и одинаковые примечания в одной заявке на проверку. В `alpha` доступ выдаётся по списку адресов, в `group-beta` — через Google Group. Обычные PR, обновления OTA и ручной запуск Tests ничего в Play не отправляют. Production выпускается отдельно вручную.

Перед мержем проверьте [Publishing overview](https://play.google.com/console/) и [примечания EN](play/listing/en-US/release-notes.txt) и [RU](play/listing/ru-RU/release-notes.txt). Обновляйте тексты в PR с изменениями приложения. CI передаёт только AAB и примечания, но [Google может включить в проверку другие сохранённые изменения](https://developers.google.com/android-publisher/concurrency-considerations). Не оставляйте в очереди неподготовленные изменения. [Managed publishing](https://support.google.com/googleplay/android-developer/answer/9859654?hl=ru) выключен для всего приложения. Одобренные изменения публикуются автоматически.

Если уже идёт проверка или найден черновик выпуска, разберите статус в Play Console и повторите упавшее задание **Google Play alpha and group-beta** в исходном запуске **Tests**. При ошибке до отправки CI отменяет изменения обоих треков. Если другая проверка уже началась, CI остановится и сохранит её. Повторный запуск пропустит сборку, уже отправленную в оба трека. Если она есть только в одном, проверьте номер версии и выберите эту же сборку из библиотеки во втором треке. Для ручного восстановления доступен артефакт **Unmumble-Play-номер** с подписанным `unmumble.aab`, материалами карточки, инструкциями и контрольными суммами. Код модератора хранится отдельно.

## 1. Карточка

| Поле | Что указать |
| --- | --- |
| Тип, категория, стоимость | App · Education · Free. Подписок и покупок в этой версии нет. После публикации бесплатной версии переход к платной установке для того же пакета ограничен. |
| Основной язык и перевод | English (United States) и Русский. Для обоих языков есть [описания, баннеры, иконка и по шесть скриншотов](play/listing/README.md). |
| Поддержка | [koreybadenis@gmail.com](mailto:koreybadenis@gmail.com) и [unmumble.online](https://unmumble.online). Подтвердите возможность публичного использования почты. |
| [Графика и ИИ](https://support.google.com/googleplay/android-developer/answer/17262077?hl=ru) | Оцените каждый объект отдельно. Тексты и композиция баннеров подготовлены с помощью ИИ. Снимки экрана сделаны в Android без генерации интерфейса. Подтвердите право на фирменные иллюстрации и историю их создания. |
| [Trader status](https://support.google.com/googleplay/android-developer/answer/17594752?hl=ru) | Для планируемой коммерческой деятельности ориентир — Trader. Юридический статус, реквизиты, страны распространения и заявления о правах подтверждает владелец. |

## 2. Policy and programs → App content

| Раздел | Что указать или проверить |
| --- | --- |
| [Privacy policy](https://support.google.com/googleplay/android-developer/answer/10144311?hl=ru) | [https://unmumble.online/privacy](https://unmumble.online/privacy). Дополнительно доступны [условия использования](https://unmumble.online/terms). |
| [Account deletion](https://support.google.com/googleplay/android-developer/answer/13327111?hl=ru) | [https://unmumble.online/delete-account](https://unmumble.online/delete-account). Внутри приложения Settings → Privacy and account → Delete account. |
| [App access](https://support.google.com/googleplay/android-developer/answer/15748846?hl=ru) | **All or some functionality is restricted**. Добавьте инструкцию из [review-access.txt](play/review-access.txt). Первая строка — заголовок. В поле Password или Access code вставьте код из закрытого файла на Mac. Имя пользователя не требуется. Если отдельных полей нет, впишите код только в приватное поле инструкций. |
| Data safety | Используйте [матрицу данных и получателей](play/data-safety.md). Звёздочками отмечено, что зависит от соглашений, настроек и обработки за пределами приложения. Проверьте эти пункты перед подтверждением. |
| [Ads](https://support.google.com/googleplay/android-developer/answer/9859455?hl=ru) | **Yes**. Реклама встречается во встроенном стороннем видеоплеере. Отсутствие собственной монетизации не исключает показ объявлений. |
| [Advertising ID](https://support.google.com/googleplay/android-developer/answer/6048248?hl=ru) | **No** для текущего Android-клиента. Нет вызовов Android Advertising ID и разрешения AD_ID. ID установки для OTA и данные веб-плееров учитываются отдельно в Data safety. |
| [Content rating](https://support.google.com/googleplay/android-developer/answer/9859655?hl=ru) | В IARC выбрать обычное приложение, не игру и не социальную сеть. Нет обмена сообщениями между пользователями, азартных механик, покупок или передачи местоположения другим пользователям. Есть динамический интернет-контент, клипы YouTube, поиск и генеративный чат. Оцените доступный контент по фактическим вопросам анкеты. Рейтинг назначит IARC. |
| [Target audience](https://support.google.com/googleplay/android-developer/answer/9867159?hl=ru) | Для первого запуска предлагается взрослая аудитория 18+, если это соответствует реальному позиционированию. Решение владельца. До выбора детских возрастных групп отдельно проверить Families, рекламу, данные, внешнее видео и чат. |
| [Financial features](https://support.google.com/googleplay/android-developer/answer/13849271?hl=ru) и [Health apps](https://support.google.com/googleplay/android-developer/answer/14738291?hl=ru) | Финансовых и медицинских функций нет. Приложение не относится к государственным сервисам, СМИ или VPN. |
| Генеративный ИИ | Обучающий чат с действиями в личном словаре. Под ответом есть Report reply → Send report. [Правила Google](https://support.google.com/googleplay/android-developer/answer/13985936?hl=en) требуют обработки жалоб и предотвращения запрещённой генерации. |

Материалы не заменяют подтверждения владельца в консоли. Публичная политика должна соответствовать указанному разработчику, контактам и фактической обработке данных. При изменении функций, SDK или OTA обновляйте заявления до релиза.

## 3. Подпись и тест

1. Google Play и сайт распространяют APK с разными подписями. Для [Android App Links](README.md) сохраните оба отпечатка в [assetlinks.json](../public/.well-known/assetlinks.json). Это позволяет открывать ссылки в обеих сборках. Установка обновления поверх существующего APK по-прежнему требует совместимой подписи.
2. Для Play сверяйте SHA-256 сертификата **App signing key** в [Play App Signing](https://support.google.com/googleplay/android-developer/answer/9842756?hl=ru). Для APK с сайта используйте `apksigner verify --print-certs unmumble.apk`. При смене сертификатов обновите и [тест App Links](../tests/preview/pwa-links.spec.ts). Перед загрузкой проверьте, что автоматический versionCode больше предыдущего. Повторный запуск для того же коммита сохраняет номер. [Выпуск новой версии](README.md#native-versions).
3. В Testing → Closed testing проверьте страны, доступ тестировщиков, контакт для отзывов и отчёт до запуска для Alpha и group-beta. После отправки проверьте в Publishing overview, что обе строки содержат один и тот же номер сборки. При ручном восстановлении сначала проверьте статус сборки в Publishing overview. Если загрузка ещё не прошла, используйте AAB и примечания из артефакта того же релизного коммита.
4. После публикации трека скопируйте ссылку вступления. Используйте [приглашение, задания и журнал отзывов](play/closed-test.md). На новом личном аккаунте к заявке Production нужны **12 участников закрытого теста с непрерывным стажем 14 дней**. Проверяющие Google получают отдельный код через App access. Его нельзя распространять среди тестировщиков.

## Служебные проверки

- Перед выпуском проверьте [актуальный target API](https://support.google.com/googleplay/android-developer/answer/11926878?hl=en), [поддержку 16 КБ](https://developer.android.com/guide/practices/page-sizes), [требования к памяти и DEX](https://support.google.com/googleplay/android-developer/answer/19029379?hl=en) и разрешения подписанного пакета. Для проверки AAB используйте [bundletool](https://developer.android.com/tools/bundletool). Отдельно проверьте вход на чистом устройстве и после обновления APK, открытие попапа, чат и повторный вход после удаления тестового аккаунта.
- В Android 0.2.3 согласие на перевод выделенного текста запоминается на устройстве. Совместимые с OTA старые APK 0.2.2 запрашивают его для каждого выделения. При выборе другого профиля в браузере завершается сеанс Cloudflare Access этой команды. [Подробности переключения](https://developers.cloudflare.com/cloudflare-one/access-controls/access-settings/session-management/#log-out-as-a-user).
- Доступ ревьюера выдаётся через `Settings → Demo access`. Пароль находится в закрытом файле `~/.config/unmumble/play-review-access.txt`, в Worker хранится только SHA-256 в base64url под именем `DEMO_CODE_SHA256`. Не добавляйте код в Git, артефакты, логи и переписку. Для ротации сначала удалите **только старый демопрофиль** через настройки, чтобы завершить его сеансы и отозвать внешние подключения. Затем замените код и хеш, проверьте вход и сразу обновите App access. Простая смена хеша не завершает старые сеансы.
- При разборе жалоб используйте приватную D1 Console базы `unmumble-prod-db`. Открывайте только отмеченный ответ. Не переносите переписку в сторонние сервисы. После проверки задокументируйте категорию проблемы, исправление и обезличенный регрессионный тест. Удалите обработанную отметку по её полному ID. При удалении чата или аккаунта связанные отметки удаляются автоматически.

```sql
SELECT id, created_at FROM feedback_submissions
WHERE id LIKE 'ai-report:%' ORDER BY created_at ASC LIMIT 50;

SELECT m.content FROM ai_chat_messages AS m
JOIN feedback_submissions AS f ON f.id = 'ai-report:' || m.id
WHERE f.id = 'ai-report:<message-id>';
```
