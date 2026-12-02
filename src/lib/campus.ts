// Справочник кампуса Торайгыров университета.
// Всё взято с официального сайта tou.edu.kz (проверено 4 ноября 2026) и карточек 2ГИС.
// Если номер кабинета на сайте не указан — поле room пустое, в интерфейсе: «уточните в колл-центре».
// Обновлять здесь: один объект = одно место или служба.

export type BuildingKind = "study" | "dorm" | "other";

export interface Building {
  id: string;
  /** Как место называется в обращениях (совпадает с разметкой сервера). */
  place: string;
  name: string;
  short: string;
  kind: BuildingKind;
  address: string;
  what: string;
  facts: string[];
  hours?: string;
  phones?: string[];
  source: string;
  /** Координаты входа (WGS84) — из карточки 2ГИС / Яндекс, см. coordSource. */
  lat: number;
  lon: number;
  coordSource: string;
}

export interface Office {
  id: string;
  name: string;
  building: string; // id здания
  room?: string;
  floor?: string;
  what: string;
  hours?: string;
  phones?: string[];
  email?: string;
  link?: string;
  /** Служба UniTOU, к которой относятся обращения по этой теме. */
  department: string;
  source: string;
}

const SITE = "https://tou.edu.kz";

export const BUILDINGS: Building[] = [
  {
    id: "A",
    place: "Корпус А",
    name: "Учебный корпус А (главный)",
    short: "А",
    kind: "study",
    address: "Павлодар, ул. Ломова, 64",
    what: "Главное здание: ректорат, деканаты, факультет компьютерных наук, центр карьеры, психолог, здравпункт, столовая и кафе.",
    facts: ["5 этажей", "Пн–Пт 09:00–18:00", "обед 13:00–14:00"],
    hours: "Пн–Пт 09:00–18:00, обед 13:00–14:00",
    phones: ["8 (7182) 67-36-85"],
    source: `${SITE}/ru/about-us/generalinfo`,
    lat: 52.265598,
    lon: 76.968007,
    coordSource: "https://2gis.kz/pavlodar/firm/70000001018654542",
  },
  {
    id: "CH139",
    place: "Корпус на Чокина, 139",
    name: "Корпус на Чокина, 139",
    short: "Ч",
    kind: "study",
    address: "Павлодар, ул. Академика Чокина, 139",
    what: "Инженерный факультет.",
    facts: ["Пн–Пт 09:00–18:00"],
    hours: "Пн–Пт 09:00–18:00, обед 13:00–14:00",
    phones: ["8 (7182) 67-36-30"],
    source: "https://2gis.kz/kk/pavlodar/firm/70000001051600790",
    lat: 52.267714,
    lon: 76.967094,
    coordSource: "https://2gis.kz/kk/pavlodar/firm/70000001051600790",
  },
  {
    id: "K1",
    place: "Кампус № 1",
    name: "Кампус № 1",
    short: "1",
    kind: "dorm",
    address: "Павлодар, ул. Толстого, 101",
    what: "Общежитие, в первую очередь для иностранных студентов, грантников, социально уязвимых и иногородних.",
    facts: ["360 мест", "162 комнаты", "спортзал", "компьютерный класс", "охрана 24/7"],
    source: `${SITE}/?option=com_content&view=article&id=4726`,
    lat: 52.274955,
    lon: 76.965308,
    coordSource: "https://2gis.kz/pavlodar/firm/70000001018659283",
  },
  {
    id: "K2",
    place: "Кампус № 2",
    name: "Кампус № 2 (юноши)",
    short: "2",
    kind: "dorm",
    address: "Павлодар, ул. Академика Чокина, 139/1",
    what: "Общежитие для юношей, открыто в 2015 году. В каждой комнате санузел и кухонный уголок.",
    facts: ["500 мест", "220 комнат", "Wi-Fi", "прачечная", "электронный пропуск"],
    source: `${SITE}/?option=com_content&view=article&id=4726`,
    lat: 52.267018,
    lon: 76.966074,
    coordSource: "https://mestam.info/kz/pavlodar/mesto/635033-dom-studentov-akademika-chokina-139-1",
  },
  {
    id: "K3",
    place: "Кампус № 3",
    name: "Кампус № 3 (девушки)",
    short: "3",
    kind: "dorm",
    address: "Павлодар, ул. Ломова, 64/2",
    what: "Общежитие для девушек, открыто в 2023 году. Коворкинг на каждом этаже, медкабинет, кабинет психолога.",
    facts: ["600 мест", "150 комнат", "Wi-Fi", "прачечная", "турникет"],
    source: `${SITE}/?option=com_content&view=article&id=4726`,
    lat: 52.26628,
    lon: 76.964613,
    coordSource: "https://2gis.kz/pavlodar/firm/70000001079691356",
  },
  {
    id: "COL",
    place: "Высший колледж",
    name: "Высший колледж ToU",
    short: "К",
    kind: "study",
    address: "Павлодар, ул. Толстого, 101а",
    what: "Высший колледж Торайгыров университета, рядом с кампусом № 1.",
    facts: ["рядом с кампусом № 1"],
    source: "https://2gis.kz/pavlodar/firm/70000001020010546",
    lat: 52.27499,
    lon: 76.964482,
    coordSource: "https://2gis.kz/pavlodar/firm/70000001020010546",
  },
  {
    id: "MED",
    place: "Медцентр",
    name: "Медцентр «Mediker Yertis»",
    short: "+",
    kind: "other",
    address: "Павлодар, ул. Чокина, 139/1",
    what: "Медицинский центр, к которому прикреплены студенты: терапевт, анализы, ЭКГ, флюорография. Тот же адрес, что у кампуса № 2.",
    facts: ["Пн–Пт", "второй филиал: ул. Павлова, 38/1"],
    phones: ["+7 701 648 83 15", "8 (7182) 73-00-23"],
    source: `${SITE}/?option=com_content&view=article&id=9861`,
    lat: 52.267018,
    lon: 76.966074,
    coordSource: "https://mestam.info/kz/pavlodar/mesto/635033-dom-studentov-akademika-chokina-139-1",
  },
];

export const OFFICES: Office[] = [
  {
    id: "health",
    name: "Здравпункт кампуса",
    building: "A",
    room: "А1-117",
    floor: "1 этаж",
    what: "Справка здравпункта для заселения в кампус.",
    department: "Здоровье и безопасность",
    source: `${SITE}/?option=com_content&view=article&id=4726`,
  },
  {
    id: "career",
    name: "Центр карьеры (Мансап орталығы)",
    building: "A",
    room: "А-117",
    what: "Практика и трудоустройство, ярмарки вакансий, помощь с резюме и собеседованием.",
    phones: ["8 (7182) 67-36-89"],
    email: "Praktika_psu@mail.ru",
    department: "Карьера и практика",
    source: `${SITE}/?option=com_content&view=article&id=8768`,
  },
  {
    id: "psy",
    name: "Служба психологической поддержки",
    building: "A",
    room: "А-119",
    what: "Бесплатная и конфиденциальная консультация: стресс перед сессией, адаптация, трудные ситуации.",
    hours: "Пн–Пт 13:00–18:00",
    phones: ["+7 705 593 31 87 (есть WhatsApp)"],
    department: "Здоровье и безопасность",
    source: `${SITE}/?option=com_content&view=article&layout=edit&id=11192`,
  },
  {
    id: "psy3",
    name: "Психолог в кампусе № 3",
    building: "K3",
    room: "106",
    what: "Тот же специалист принимает по утрам прямо в кампусе.",
    hours: "Пн–Пт 09:00–13:00",
    phones: ["+7 705 593 31 87"],
    department: "Здоровье и безопасность",
    source: `${SITE}/?option=com_content&view=article&layout=edit&id=11192`,
  },
  {
    id: "fcs",
    name: "Факультет компьютерных наук (деканат)",
    building: "A",
    room: "218",
    floor: "2 этаж",
    what: "Вопросы студентов факультета: расписание, заявления, справки.",
    phones: ["8 (7182) 67-36-29, вн. 1184", "+7 705 725 62 03"],
    department: "Учебный процесс",
    source: `${SITE}/ru/component/departments`,
  },
  {
    id: "intl",
    name: "Департамент международного сотрудничества",
    building: "A",
    room: "115Б",
    what: "Иностранные студенты, академическая мобильность, обмен.",
    department: "Иностранные студенты",
    source: `${SITE}/kz/`,
  },
  {
    id: "callcenter",
    name: "Колл-центр университета",
    building: "A",
    what: "Общие вопросы студентов. Есть Telegram-бот @TOU_FAQ_BOT.",
    phones: ["+7 705 118 60 21", "+7 (7182) 67-37-04, вн. 2005"],
    link: "https://t.me/TOU_FAQ_BOT",
    department: "Прочее",
    source: `${SITE}/?option=com_content&view=callcenter`,
  },
  {
    id: "helpdesk",
    name: "Help Desk: компьютеры и техника",
    building: "A",
    what: "Wi-Fi, личный кабинет, портал, компьютерные классы.",
    phones: ["+7 707 497 13 49"],
    department: "IT и цифровые сервисы",
    source: `${SITE}/?option=com_content&view=callcenter`,
  },
  {
    id: "dot",
    name: "Help Desk: дистанционное обучение",
    building: "A",
    what: "Вопросы по системе ДОТ (dot.tou.edu.kz).",
    phones: ["+7 777 654 76 08", "+7 778 446 70 30"],
    department: "IT и цифровые сервисы",
    source: `${SITE}/?option=com_content&view=callcenter`,
  },
  {
    id: "admission",
    name: "Приёмная комиссия",
    building: "A",
    what: "Поступление и перевод.",
    phones: ["8 (705) 406-22-66", "8 (7182) 67-37-73", "8 (707) 406-22-66"],
    department: "Офис регистратора",
    source: `${SITE}/?option=com_content&view=callcenter`,
  },
  {
    id: "registrar",
    name: "Офис регистратора",
    building: "A",
    what: "Справки, транскрипты, перевод, восстановление, академический отпуск.",
    phones: ["8 (7182) 67-36-85 (канцелярия)"],
    email: "pgu@tou.edu.kz",
    department: "Офис регистратора",
    source: `${SITE}/ru/component/departments`,
  },
  {
    id: "dorm-apply",
    name: "Заявка на кампус",
    building: "A",
    what: "Подаётся онлайн в личном кабинете студента. Оплата 158 000 тг за 10 месяцев через Halyk или Kaspi.",
    link: `${SITE}/?option=com_content&view=article&id=7823`,
    department: "Общежития",
    source: `${SITE}/?option=com_content&view=article&id=4726`,
  },
  {
    id: "library",
    name: "Библиотека имени Бейсембаева",
    building: "A",
    what: "Учебники, читальные залы, электронный каталог.",
    link: "http://irbis.tou.edu.kz",
    department: "Библиотека",
    source: `${SITE}/ru/about-us/generalinfo`,
  },
  {
    id: "canteen",
    name: "Столовая и кафе",
    building: "A",
    what: "Обеды и кофе между парами.",
    department: "Питание",
    source: "https://2gis.kz/pavlodar/firm/70000001018654542",
  },
  {
    id: "medcenter",
    name: "Медцентр «Mediker Yertis»",
    building: "MED",
    what: "Прикрепление, справки 086 и 075у, флюорография, анализы.",
    phones: ["+7 701 648 83 15", "8 (7182) 73-00-23"],
    department: "Здоровье и безопасность",
    source: `${SITE}/?option=com_content&view=article&id=9861`,
  },
];

export const UNIVERSITY = {
  name: "Торайгыров университет",
  address: "140008, Павлодар, ул. Ломова, 64",
  phone: "8 (7182) 67-36-85",
  email: "pgu@tou.edu.kz",
  site: SITE,
  faculties: 8,
  students: "8 968 (на 31.12.2024)",
};

export function buildingById(id: string): Building | undefined {
  return BUILDINGS.find((b) => b.id === id);
}

/** Маршрут в 2ГИС до точки (долгота, широта). */
export function routeLink(b: Pick<Building, "lat" | "lon">): string {
  return `https://2gis.kz/pavlodar/directions/points/%7C${b.lon}%2C${b.lat}`;
}

/** Этаж по номеру кабинета: «А1-117» → 1, «218» → 2, «115Б» → 1. Это правило нумерации, а не план здания. */
export function floorOf(room?: string): number | null {
  if (!room) return null;
  const m = room.match(/^[АA](\d)-\d{3}/) || room.match(/^[АA]?-?(\d)\d{2}/);
  return m ? Number(m[1]) : null;
}

/** Расстояние в метрах (формула гаверсинусов). */
export function distanceM(a: { lat: number; lon: number }, b: { lat: number; lon: number }): number {
  const R = 6371000;
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLon = toRad(b.lon - a.lon);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

export function mapLink(address: string): string {
  return `https://2gis.kz/pavlodar/search/${encodeURIComponent(address.replace("Павлодар, ", ""))}`;
}

export function telLink(phone: string): string {
  const digits = phone.split(",")[0].replace(/\(.*?есть.*?\)/, "").replace(/[^\d+]/g, "");
  return `tel:${digits.startsWith("8") ? "+7" + digits.slice(1) : digits}`;
}
