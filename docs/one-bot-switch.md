# Незавершено: перехід замовлень магазину на @brightdentistry_bot

**Стан на 20.12.2026.** Код злито ([PR #11](https://github.com/androsovzp/brightdentistry/pull/11)) і розгорнуто на Render та Vercel. Змінні ще не задані, тому замовлення надсилає старий бот @brightshopua_bot. Чекаємо на доступ до групи замовлень.

Виконувати **саме в цьому порядку**: якщо почати з Vercel, покупці не зможуть оформити замовлення.

- [ ] **Telegram:** додати @brightdentistry_bot у групу замовлень.
- [ ] **Render** → `bright-backend` → Environment:
  - `ORDERS_CHAT_ID` — те саме значення, що `TELEGRAM_CHAT_ID` у Vercel (від'ємне число);
  - `SITE_API_SECRET` — якщо змінної немає, додати кнопкою Generate.
- [ ] **Перевірити бекенд:** `curl -X POST https://bright-backend-umt1.onrender.com/api/orders` має відповісти `401`. Відповідь `503` означає, що якоїсь змінної бракує.
- [ ] **Vercel** → Environment Variables: `BACKEND_URL=https://bright-backend-umt1.onrender.com`, `BACKEND_API_SECRET` = значення `SITE_API_SECRET` з Render. Потім Redeploy.
- [ ] **Тестове замовлення** на сайті з коментарем «ТЕСТ» приходить у групу від @brightdentistry_bot.
- [ ] **Вебпанель:** тестове замовлення видно в розділі «Замовлення» з позначкою «Надіслано в групу».
- [ ] **Прибрати старий шлях:** видалити `TELEGRAM_BOT_TOKEN` і `TELEGRAM_CHAT_ID` з Vercel, а `lib/telegram.js` і перехідну гілку в `pages/api/order.js` — з коду. @brightshopua_bot вимкнути.

**Якщо щось пішло не так** (до останнього кроку): прибрати з Vercel `BACKEND_URL` і `BACKEND_API_SECRET` та зробити Redeploy. Замовлення знову підуть через старого бота.

Як це влаштовано — [backend/README.md](../backend/README.md), розділ «Замовлення магазину».
