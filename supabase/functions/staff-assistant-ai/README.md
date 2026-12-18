# staff-assistant-ai

Ажилтны туслах (admin → ✦ Туслах) дүрмээр ойлгоогүй мөрийг AI-д өгч, туслахын
өөрийн команд болгон хувиргадаг Edge Function.

- AI өгөгдлийн санд юу ч бичихгүй. Зөвхөн командын бичвэр буцаана.
- Командыг admin хуудас өөрөө ажиллуулдаг. Хадгалах, устгах бүрийн өмнө ажилтан
  «Хадгалах / Устгах» товч дарж баталгаажуулна.
- API түлхүүр зөвхөн энэ функцийн secret-д хадгалагдана. Хөтөч рүү очдоггүй.
- Зөвхөн нэвтэрсэн ажилтан (`is_cryo_employee()`) дуудаж чадна.
- AI-д ажилтны бичсэн мөр, үйлчилгээний нэрс, ажилтны нэрс л очно.
  Үйлчлүүлэгчийн жагсаалт очдоггүй.
- Функц байхгүй эсвэл тохируулаагүй бол туслах өмнөх шигээ ажиллана.

## Суулгах

```sh
supabase link --project-ref <project-ref>
supabase secrets set ANTHROPIC_API_KEY=sk-ant-...
supabase functions deploy staff-assistant-ai
```

## Тохиргоо (secrets)

| Нэр | Утга | Анхдагч |
|---|---|---|
| `AI_PROVIDER` | `claude`, `gemini`, `ollama` | `claude` |
| `AI_MODEL` | загварын нэр | `claude-haiku-5-5` / `gemini-2.5-flash-lite` / `qwen2.5:7b` |
| `ANTHROPIC_API_KEY` | Claude-д | — |
| `GEMINI_API_KEY` | Gemini-д | — |
| `OLLAMA_URL`, `OLLAMA_TOKEN` | өөрийн компьютер дээрх загварт (Supabase-ээс хүрэх ёстой) | — |
| `ALLOWED_ORIGINS` | таслалаар тусгаарласан домэйн | `https://www.cryomongolia.mn,https://cryomongolia.mn` |

Провайдер солих нь нэг secret солиход хангалттай: код өөрчлөх шаардлагагүй.

## Тест

```sh
node scripts/test-assistant-ai.mjs
```
