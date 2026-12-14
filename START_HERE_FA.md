# شروع کار با PolySia

[نسخهٔ نصب‌شده در هلسینکی](docs/project-state.md#foundation-v25-release) را بررسی کن. سپس از پوشهٔ پروژه روی لپ‌تاپ تونل را باز کن و پنجره را باز نگه دار.

```powershell
.\tools\connect.ps1 -Server Hetzner-Finland-Helsinki-01
```

- از [وضعیت سرویس](http://127.0.0.1:18765/health) یا دستور `python3 tools/ops.py status --json` روی میزبان، نسخه و آماده‌بودن سرویس را بررسی کن.
- اگر نسخهٔ نصب‌شده شامل Discovery است، [محیط پژوهش](http://127.0.0.1:18765/) را برای مقایسه و ذخیرهٔ پیش‌نویس باز کن. برای شبیه‌سازی از [API و خط فرمان](README.md#run-the-development-release) استفاده کن.
- برای پشتیبان‌گیری و بازیابی، [راهنمای اپراتور](docs/recovery.md) را بخوان.

برای ادامهٔ توسعه، [مأموریت جاری](docs/project-state.md#current-source-and-continuation)، [راهنمای اجرا](AGENTS.md) و [شواهد پذیرش](docs/acceptance.md) را ببین. معامله با پول واقعی مجوز مالی جداگانه می‌خواهد.
