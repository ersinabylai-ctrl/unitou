// Поэтажная схема главного корпуса А (ул. Ломова, 64).
// Номера кабинетов и этажи — реальные: с tou.edu.kz и вкладки «Внутри» в 2ГИС (проверено 10 ноября 2026).
// Поэтажного плана в открытом доступе нет, поэтому расположение на схеме условное:
// первая цифра номера — этаж, последние две — место вдоль коридора (нечётные сверху, чётные снизу).
// Дополнять здесь: одна запись = одно место.

export type FloorKind = "office" | "dean" | "health" | "food" | "service" | "study";

export interface FloorPlace {
  id: string;
  floor: number;
  room?: string;
  name: string;
  /** Короткая подпись прямо на схеме. */
  short: string;
  what: string;
  kind: FloorKind;
  /** Крыло, если номер не указан, а крыло известно. */
  wing?: "left" | "right";
  source: string;
  /** Служба UniTOU для обращения о проблеме здесь. */
  department: string;
}

export const FLOOR_COUNT = 5;

const TOU = "https://tou.edu.kz";
const GIS = "https://2gis.kz/pavlodar/firm/70000001018654542/tab/inside";

export const FLOOR_PLACES: FloorPlace[] = [
  // 1 этаж
  { id: "f-health", short: "Здравпункт", floor: 1, room: "А1-117", name: "Здравпункт", what: "Справки для заселения в кампус, первая помощь.", kind: "health", source: `${TOU}/?option=com_content&view=article&id=4726`, department: "Здоровье и безопасность" },
  { id: "f-career", short: "Карьера", floor: 1, room: "А-117", name: "Центр карьеры", what: "Практика, вакансии, помощь с резюме.", kind: "office", source: `${TOU}/?option=com_content&view=article&id=8768`, department: "Карьера и практика" },
  { id: "f-psy", short: "Психолог", floor: 1, room: "А-119", name: "Психологическая поддержка", what: "Бесплатно и конфиденциально, Пн–Пт 13:00–18:00.", kind: "health", source: `${TOU}/?option=com_content&view=article&layout=edit&id=11192`, department: "Здоровье и безопасность" },
  { id: "f-intl", short: "Межд. отдел", floor: 1, room: "115Б", name: "Международное сотрудничество", what: "Иностранные студенты, академическая мобильность.", kind: "office", source: `${TOU}/kz/`, department: "Иностранные студенты" },
  { id: "f-itschool", short: "IT-School", floor: 1, room: "А-122", name: "IT-School", what: "Курсы по IT при университете.", kind: "study", source: GIS, department: "IT и цифровые сервисы" },
  { id: "f-copy", short: "Копицентр", floor: 1, wing: "right", name: "Копицентр «Лист.Ок»", what: "Печать и копии. Правое крыло.", kind: "service", source: GIS, department: "Прочее" },
  { id: "f-bakery", short: "Пекарня", floor: 1, name: "Пекарня № 5", what: "Выпечка и кофе.", kind: "food", source: GIS, department: "Питание" },
  { id: "f-cowork", short: "Коворкинг", floor: 1, name: "Коворкинг-центр", what: "Место, где можно заниматься между парами.", kind: "study", source: GIS, department: "Учебный процесс" },
  { id: "f-atm", short: "Банкомат", floor: 1, name: "Банкомат и терминал Halyk", what: "Снять наличные, оплатить кампус.", kind: "service", source: GIS, department: "Прочее" },
  // 2 этаж
  { id: "f-fcs", short: "Деканат ФКН", floor: 2, room: "218", name: "Деканат факультета компьютерных наук", what: "Расписание, заявления, справки факультета.", kind: "dean", source: `${TOU}/ru/component/university?faculty=95`, department: "Учебный процесс" },
  { id: "f-chekhov", short: "Кофейня", floor: 2, name: "Кофейня Chekhov", what: "Кофе между парами.", kind: "food", source: GIS, department: "Питание" },
  // 3 этаж
  { id: "f-econ", short: "Деканат ФЭП", floor: 3, room: "А-332", name: "Факультет экономики и права", what: "Деканат факультета.", kind: "dean", source: GIS, department: "Учебный процесс" },
  { id: "f-hum", short: "Деканат ФГСН", floor: 3, room: "А-323", name: "Факультет гуманитарных и социальных наук", what: "Деканат факультета.", kind: "dean", source: GIS, department: "Учебный процесс" },
  // 5 этаж
  { id: "f-nat", short: "Деканат ФЕН", floor: 5, room: "А-509", name: "Факультет естественных наук", what: "Деканат: биология, география, химия.", kind: "dean", source: `${TOU}/ru/component/university?faculty=95`, department: "Учебный процесс" },
];

/** Разбор номера: «А-332» → этаж 3, место 32; «А1-117» → 1, 17, блок «А1»; «218» → 2, 18. */
export function parseRoom(input: string): { floor: number; pos: number; code: string } | null {
  const s = input.trim().toUpperCase().replace(/A/g, "А").replace(/\s+/g, "");
  const m = s.match(/^(?:А(\d)?-?)?(\d)(\d{2})([А-ЯA-Z])?$/);
  if (!m) return null;
  const floor = Number(m[2]);
  if (floor < 1 || floor > FLOOR_COUNT) return null;
  const block = m[1] ? `А${m[1]}-` : s.startsWith("А") ? "А-" : "";
  return { floor, pos: Number(m[3]), code: `${block}${m[2]}${m[3]}${m[4] ?? ""}` };
}

export function placesOnFloor(floor: number) {
  return FLOOR_PLACES.filter((p) => p.floor === floor);
}
