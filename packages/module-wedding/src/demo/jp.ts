import { isoAt, makeTokenOf, type DemoBudgetRow, type DemoDataset, type DemoEvent, type DemoGuest, type Side } from "./types.js";

// Spec: DEMO-PLAN "Dataset JP". Names must match gifts/seed.ts, which looks guests up by displayName.

const OFFSET = "+09:00";
const at = (date: string, hhmm: string) => isoAt(date, hhmm, OFFSET);

const inGroup = (g: DemoGuest, ...words: string[]) => words.some((w) => g.groupLabel.includes(w));

const events: DemoEvent[] = [
  {
    key: "kaoawase",
    kind: "other",
    title: "顔合わせ食事会",
    startsAt: at("2026-11-08", "12:00"),
    venueName: "料亭 みやこ 個室",
    familyOnly: true,
    rsvpEnabled: false,
    seedAnswers: false,
    invite: (g) => inGroup(g, "親族"),
    schedule: [
      { at: at("2026-11-08", "11:45"), title: "両家集合" },
      { at: at("2026-11-08", "12:00"), title: "乾杯" },
      { at: at("2026-11-08", "12:30"), title: "婚約記念品の交換" },
      { at: at("2026-11-08", "14:00"), title: "お開き" },
    ],
  },
  {
    key: "kyoshiki",
    kind: "jp_kyoshiki",
    startsAt: at("2027-04-17", "11:00"),
    doorsAt: at("2027-04-17", "10:30"),
    venueName: "ガーデンテラス 柊 チャペル",
    familyOnly: false,
    rsvpEnabled: true,
    seedAnswers: true,
    invite: () => true,
    schedule: [
      { at: at("2027-04-17", "10:30"), title: "受付" },
      { at: at("2027-04-17", "11:00"), title: "挙式（人前式）" },
      { at: at("2027-04-17", "11:30"), title: "フラワーシャワー" },
      { at: at("2027-04-17", "11:40"), title: "集合写真" },
    ],
  },
  {
    key: "hiroen",
    kind: "jp_hiroen",
    startsAt: at("2027-04-17", "12:00"),
    doorsAt: at("2027-04-17", "11:30"),
    venueName: "ガーデンテラス 柊 二階 桜の間",
    familyOnly: false,
    rsvpEnabled: true,
    seedAnswers: true,
    invite: () => true,
    schedule: [
      { at: at("2027-04-17", "12:00"), title: "新郎新婦入場" },
      { at: at("2027-04-17", "12:10"), title: "主賓祝辞" },
      { at: at("2027-04-17", "12:20"), title: "乾杯" },
      { at: at("2027-04-17", "13:10"), title: "お色直し" },
      { at: at("2027-04-17", "14:00"), title: "両親への手紙" },
      { at: at("2027-04-17", "14:30"), title: "お開き" },
    ],
  },
  {
    key: "nijikai",
    kind: "jp_nijikai",
    startsAt: at("2027-04-17", "18:30"),
    doorsAt: at("2027-04-17", "18:00"),
    venueName: "ダイニング 灯 渋谷",
    // The fee has no time, so it lives here and not in the run-of-show.
    notes: "会費制 男性 8,000円 / 女性 7,000円",
    familyOnly: false,
    rsvpEnabled: true,
    seedAnswers: false,
    invite: (g) => inGroup(g, "友人", "同僚", "茶道部"),
    schedule: [
      { at: at("2027-04-17", "18:30"), title: "開始" },
      { at: at("2027-04-17", "19:30"), title: "ゲーム" },
      { at: at("2027-04-17", "20:30"), title: "お開き" },
    ],
  },
];

const guest = (
  key: string,
  displayName: string,
  furigana: string | undefined,
  side: Side,
  groupLabel: string,
  partyCap: number,
  answer: DemoGuest["answer"],
  extra: Partial<Pick<DemoGuest, "locale" | "address">> = {},
): DemoGuest => ({
  key,
  displayName,
  ...(furigana ? { furigana } : {}),
  honorific: "",
  side,
  groupLabel,
  partyCap,
  locale: extra.locale ?? null,
  answer,
  ...(extra.address ? { address: extra.address } : {}),
});

const guests: DemoGuest[] = [
  guest("yamada", "山田 太郎", "やまだ たろう", "groom", "新郎上司 (主賓)", 1, 1, {
    address: { furigana: "やまだ たろう", postalCode: "150-0001", address: "東京都渋谷区神宮前1-2-3" },
  }),
  guest("satokoji", "佐藤 浩二", "さとう こうじ", "groom", "新郎親族", 2, 2),
  guest("satomegumi", "佐藤 恵", "さとう めぐみ", "groom", "新郎親族", 1, 1),
  guest("suzuki", "鈴木 一郎", "すずき いちろう", "groom", "新郎友人", 1, 1),
  guest("nakajima", "中島 健", "なかじま けん", "groom", "新郎友人", 1, 1),
  guest("ogawa", "小川 翔太", "おがわ しょうた", "groom", "新郎友人", 1, "no"),
  guest("ishii", "石井 直樹", "いしい なおき", "groom", "新郎同僚", 1, 1),
  guest("morimoto", "森本 さやか", "もりもと さやか", "groom", "新郎同僚", 1, null),
  guest("satokazuko", "佐藤 和子", "さとう かずこ", "groom", "新郎親族 (祖母)", 1, 1),
  guest("fujita", "藤田 誠", "ふじた まこと", "groom", "新郎恩師", 2, 2),
  guest("nishimura", "西村 大介", "にしむら だいすけ", "groom", "新郎友人", 1, 1),
  guest("murakami", "村上 拓也", "むらかみ たくや", "groom", "新郎同僚", 1, null),
  guest("takahashikeiko", "高橋 恵子", "たかはし けいこ", "bride", "新婦親族", 1, 1),
  guest("takahashiosamu", "高橋 修", "たかはし おさむ", "bride", "新婦親族", 2, 2),
  guest("tanaka", "田中 由紀", "たなか ゆき", "bride", "新婦友人", 1, 1),
  guest("ito", "伊藤 美穂", "いとう みほ", "bride", "新婦友人", 1, 1),
  guest("watanabe", "渡辺 彩", "わたなべ あや", "bride", "新婦友人", 1, "no"),
  guest("kato", "加藤 真理", "かとう まり", "bride", "新婦上司 (主賓)", 1, 1, {
    address: { furigana: "かとう まり", postalCode: "160-0022", address: "東京都新宿区新宿4-5-6" },
  }),
  guest("yoshida", "吉田 春香", "よしだ はるか", "bride", "新婦同僚", 1, 1),
  guest("yamamoto", "山本 結衣", "やまもと ゆい", "bride", "新婦同僚", 1, null),
  guest("nakamura", "中村 千尋", "なかむら ちひろ", "bride", "新婦友人", 1, 1),
  guest("kobayashi", "小林 雅人", "こばやし まさと", "bride", "新婦親族", 3, 3),
  guest("matsumoto", "松本 綾", "まつもと あや", "bride", "茶道部", 1, 1),
  guest("inoue", "井上 智子", "いのうえ ともこ", "bride", "茶道部", 1, 1),
  guest("thu", "Nguyễn Minh Thư", undefined, "both", "留学時代の友人", 1, 1, { locale: "vi" }),
  guest("kimura", "木村 隆", "きむら たかし", "both", "共通の友人", 2, "no"),
];

const budget: DemoBudgetRow[] = [
  { category: "会場", title: "挙式・披露宴 60名", side: "both", estimate: 3_200_000, actual: null, paid: 500_000, vendor: "ガーデンテラス 柊", due: "2027-04-03", notes: "内金" },
  { category: "衣装", title: "ウェディングドレス・タキシード", side: "both", estimate: 450_000, actual: 420_000, paid: 420_000, due: "2027-03-20" },
  { category: "写真", title: "前撮り・当日撮影", side: "both", estimate: 280_000, actual: null, paid: 100_000, due: "2027-04-17" },
  { category: "ペーパー", title: "招待状 印刷 60部", side: "both", estimate: 30_000, actual: 27_500, paid: 27_500, due: "2027-02-10" },
  { category: "引出物", title: "引出物・引菓子 60名分", side: "both", estimate: 360_000, actual: null, paid: 0, due: "2027-04-03" },
  { category: "顔合わせ", title: "食事会", side: "both", estimate: 60_000, actual: 58_800, paid: 58_800, vendor: "料亭 みやこ", due: "2026-11-08" },
];

export const DEMO_JP: DemoDataset = {
  market: "jp",
  slug: "kenta-misaki",
  title: "健太 & 美紗",
  templateId: "jp-yui",
  // The jp-yui sample bride is 高橋 美咲; the demo bride is 高橋 美紗. She keeps her family name: a Japanese invitation
  // introduces both families under their own names (両家), so a married surname would read wrong.
  content: {
    couple: {
      groom: { name: "健太", fullName: "佐藤 健太", reading: "さとう けんた" },
      bride: { name: "美紗", fullName: "高橋 美紗", reading: "たかはし みさ" },
    },
    message: {
      title: "ごあいさつ",
      body:
        "茶道部の先輩と後輩として出会い 七年の月日が経ちました\n" +
        "これまで支えてくださった皆様に ささやかながら感謝の気持ちをお伝えできれば幸いです\n" +
        "当日は 美紗の祖母が仕立ててくれた白無垢で お迎えいたします",
    },
    closing: "皆様のお越しを ふたり 心よりお待ちしております",
  },
  weddingDay: "2027-04-17",
  events,
  guests,
  budget,
  tokenOf: makeTokenOf("demo-jp-"),
};
