// إعدادات الموقع: عدّل هنا بس.
export const CONFIG = {
  // Supabase: رابط المشروع والمفتاح العام (anon / publishable). لو موجودين، الموقع يشتغل عليهم بدل الشيت.
  SUPABASE_URL: 'https://zgabsblkkffyosfqusqu.supabase.co',
  SUPABASE_KEY: 'sb_publishable_6oresG2UYowJAkuQK4MQgg_YOBLHr-g',

  // (بديل) رابط Web App بتاع Apps Script (اللي بيخلص بـ /exec). لو فاضي والموقع شغّال محلياً، يشتغل على نسخة تجريبية من الشيت.
  API_URL: '',

  // كل كام ثانية الموقع يشيّك على الشيت
  POLL_MS: 15000,

  SITE_NAME: 'غرفة عمليات المئوية',
  SITE_SUB: 'أمانة محافظة جدة · آي فوكس',
  SHEET_URL: 'https://docs.google.com/spreadsheets/d/1fJ6HeXEAqg1g5yWAuEjFFLgqO9ZhaBbdsQr3JFiUTUQ/edit',

  // موعد الحفل الختامي (توقيت جدة)
  CEREMONY: '2027-01-08T00:00:00+03:00',
  RANGE: ['2026-12-01', '2027-01-21'],

  // مسار الحملة: كل مرحلة بلونها (خطوط المترو) وتواريخها
  PHASES: [
    { name: 'تجهيز', short: 'التجهيز', from: '2026-12-01', to: '2026-12-09', color: '#b9b2f0', note: 'قبل 10 ديسمبر' },
    { name: '1. التشويق', short: 'التشويق', from: '2026-12-10', to: '2026-12-19', color: '#2ee6d6', note: '10–19 ديسمبر' },
    { name: '2. الإعلان', short: 'الإعلان', from: '2026-12-20', to: '2026-12-20', color: '#7fb2ff', note: '20 ديسمبر' },
    { name: '3. الحكاية', short: 'الحكاية', from: '2026-12-21', to: '2027-01-07', color: '#ff8f6b', note: '21 ديسمبر – 7 يناير' },
    { name: '4. يوم الحفل', short: 'يوم الحفل', from: '2027-01-08', to: '2027-01-08', color: '#ffd166', note: '8 يناير' },
    { name: '5. الإرث', short: 'الإرث', from: '2027-01-09', to: '2027-01-21', color: '#d79cff', note: '9–21 يناير' },
  ],
  IDEAS_PHASE: { name: 'أفكار مقترحة', short: 'أفكار', color: '#a9a6c4' },
};
