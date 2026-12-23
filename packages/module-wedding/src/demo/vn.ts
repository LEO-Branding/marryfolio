import { isoAt, makeTokenOf, type DemoBudgetRow, type DemoDataset, type DemoEvent, type DemoGuest, type Side } from "./types.js";

// Spec: DEMO-PLAN "Dataset VN". Names must match gifts/seed.ts, which looks guests up by displayName.

const OFFSET = "+07:00";
const at = (date: string, hhmm: string) => isoAt(date, hhmm, OFFSET);

const HAI = "chú Trần Văn Hải";
const HOA = "cô Lê Thị Hoa";
const DUC = "Đức (MC)";
const NGOC = "Ngọc (phù dâu)";

const relatives = (g: DemoGuest) => g.groupLabel.startsWith("Họ hàng");

const events: DemoEvent[] = [
  {
    key: "an-hoi",
    kind: "vn_an_hoi",
    startsAt: at("2026-12-05", "09:00"),
    venueName: "Tư gia nhà gái",
    address: "Số 18 ngõ Cây Gạo, Ô Chợ Dừa, Hà Nội",
    familyOnly: true,
    rsvpEnabled: false,
    seedAnswers: false,
    invite: relatives,
    schedule: [
      { at: at("2026-12-05", "08:15"), title: "Nhà trai tập trung", owners: HAI, side: "groom" },
      { at: at("2026-12-05", "09:00"), title: "Đoàn bê lễ vào nhà (6 mâm quả)", owners: HAI, side: "groom" },
      { at: at("2026-12-05", "09:20"), title: "Hai họ giới thiệu, trao lễ", side: "both" },
      { at: at("2026-12-05", "10:00"), title: "Thắp hương gia tiên", owners: HOA, side: "bride" },
      { at: at("2026-12-05", "10:30"), title: "Mời nước, chụp ảnh", owners: HOA, side: "bride" },
    ],
  },
  {
    key: "vu-quy",
    kind: "vn_vu_quy",
    startsAt: at("2026-12-19", "08:30"),
    venueName: "Tư gia nhà gái",
    familyOnly: true,
    rsvpEnabled: false,
    seedAnswers: false,
    invite: relatives,
    schedule: [
      { at: at("2026-12-19", "08:00"), title: "Đón nhà trai", owners: HOA, side: "bride" },
      { at: at("2026-12-19", "08:30"), title: "Xin dâu, lễ gia tiên", owners: HOA, side: "bride" },
      {
        at: at("2026-12-19", "09:15"),
        title: "Cô dâu chào họ hàng, xuất phát",
        owners: NGOC,
        side: "bride",
        auspiciousNote: "Giờ đẹp 09:15–09:45",
      },
    ],
  },
  {
    key: "thanh-hon",
    kind: "vn_thanh_hon",
    startsAt: at("2026-12-19", "10:30"),
    venueName: "Tư gia nhà trai",
    address: "Thôn Đông Hưng, Tiên Tiến, Hưng Yên",
    familyOnly: false,
    rsvpEnabled: false,
    seedAnswers: false,
    invite: relatives,
    schedule: [
      { at: at("2026-12-19", "10:30"), title: "Đón dâu về", owners: HAI, side: "groom" },
      { at: at("2026-12-19", "10:45"), title: "Lễ gia tiên nhà trai", owners: HAI, side: "groom" },
      { at: at("2026-12-19", "11:15"), title: "Ra mắt họ hàng", owners: HAI, side: "groom" },
      { at: at("2026-12-19", "11:45"), title: "Cỗ cưới tại nhà", owners: HAI, side: "groom" },
    ],
  },
  {
    key: "tiec-cuoi",
    kind: "vn_tiec_cuoi",
    startsAt: at("2026-12-20", "18:30"),
    doorsAt: at("2026-12-20", "17:30"),
    venueName: "Nhà hàng Bến Sen, sảnh Ngọc Lan",
    address: "Bồ Đề, Hà Nội",
    familyOnly: false,
    rsvpEnabled: true,
    seedAnswers: true,
    invite: () => true,
    schedule: [
      { at: at("2026-12-20", "17:30"), title: "Đón khách, chụp ảnh", side: "both" },
      { at: at("2026-12-20", "18:30"), title: "Khai tiệc, phát biểu hai họ", owners: DUC, side: "both" },
      { at: at("2026-12-20", "18:50"), title: "Rót rượu, cắt bánh", owners: DUC, side: "both" },
      { at: at("2026-12-20", "19:00"), title: "Nhập tiệc, văn nghệ", owners: DUC, side: "both" },
      { at: at("2026-12-20", "21:00"), title: "Tiễn khách", owners: DUC, side: "both" },
    ],
  },
];

const guest = (
  key: string,
  displayName: string,
  honorific: string,
  side: Side,
  groupLabel: string,
  partyCap: number,
  answer: DemoGuest["answer"],
  locale: DemoGuest["locale"] = null,
): DemoGuest => ({ key, displayName, honorific, side, groupLabel, partyCap, locale, answer });

const guests: DemoGuest[] = [
  { ...guest("nam", "Nguyễn Văn Nam", "anh", "groom", "Bạn đại học", 2, 2), message: "Chúc hai bạn trăm năm hạnh phúc!" },
  guest("hai", "Trần Văn Hải", "chú", "groom", "Họ hàng nhà trai", 4, 4),
  guest("hong", "Trần Thị Hồng", "cô", "groom", "Họ hàng nhà trai", 3, 3),
  guest("ducanh", "Phạm Đức Anh", "anh", "groom", "Bạn đại học", 1, 1),
  guest("tung", "Vũ Thanh Tùng", "anh", "groom", "Đồng nghiệp chú rể", 2, null),
  guest("quan", "Đỗ Minh Quân", "anh", "groom", "Đồng nghiệp chú rể", 1, "no"),
  guest("thu", "Hoàng Thị Thu", "chị", "groom", "Đồng nghiệp chú rể", 2, 2),
  guest("luc", "Trần Văn Lực", "bác", "groom", "Họ hàng nhà trai", 5, 5),
  guest("hanh", "Nguyễn Thị Hạnh", "bà", "groom", "Hàng xóm quê nội", 2, null),
  guest("huy", "Bùi Quang Huy", "anh", "groom", "Bạn cấp ba", 2, 1),
  guest("tuan", "Lê Quang Tuấn", "chú", "bride", "Họ hàng nhà gái", 4, 4),
  guest("hoa", "Lê Thị Hoa", "cô", "bride", "Họ hàng nhà gái", 3, 3),
  guest("maianh", "Phạm Thị Mai Anh", "chị", "bride", "Bạn đại học", 2, 2),
  guest("lan", "Nguyễn Thị Lan", "chị", "bride", "Đồng nghiệp cô dâu", 3, 2),
  guest("ngocanh", "Đặng Ngọc Ánh", "em", "bride", "Phù dâu", 1, 1),
  guest("dung", "Trịnh Văn Dũng", "anh", "bride", "Đồng nghiệp cô dâu", 2, "no"),
  guest("yen", "Phan Thị Yến", "chị", "bride", "Đồng nghiệp cô dâu", 1, null),
  guest("thang", "Lê Văn Thắng", "bác", "bride", "Họ hàng nhà gái", 4, 3),
  guest("trang", "Đinh Thu Trang", "chị", "bride", "Bạn cấp ba", 2, 2),
  guest("hieu", "Cao Minh Hiếu", "anh", "bride", "Hàng xóm Ô Chợ Dừa", 2, null),
  guest("thanh", "Nguyễn Hữu Thành", "thầy", "both", "Thầy cô", 2, 2),
  guest("bich", "Võ Thị Bích", "cô", "both", "Thầy cô", 1, 1),
  // Left unanswered on purpose: the e2e scenario submits Hana's RSVP live (the cross-locale moment).
  guest("hana", "Hana Sato", "", "both", "Bạn quốc tế", 2, null, "ja"),
  guest("bao", "Lý Gia Bảo", "anh", "both", "Bạn chung", 2, "no"),
];

const budget: DemoBudgetRow[] = [
  { category: "Lễ ăn hỏi", title: "6 mâm quả + tráp", side: "groom", estimate: 12_000_000, actual: 13_500_000, paid: 13_500_000, vendor: "Tráp Hồng Hà", due: "2026-12-03" },
  { category: "Tiệc cưới", title: "35 mâm x 3,800,000", side: "both", estimate: 133_000_000, actual: null, paid: 40_000_000, vendor: "Nhà hàng Bến Sen", due: "2026-12-20", notes: "Đặt cọc" },
  { category: "Trang phục", title: "Áo dài cưới + vest", side: "both", estimate: 18_000_000, actual: 16_800_000, paid: 16_800_000, vendor: "May Thu Trang", due: "2026-12-10" },
  { category: "Ảnh & phim", title: "Chụp ngày cưới + phóng sự", side: "both", estimate: 25_000_000, actual: null, paid: 10_000_000, vendor: "Studio Mây", due: "2026-12-20" },
  { category: "Thiệp", title: "In 220 thiệp A5 gấp", side: "both", estimate: 4_400_000, actual: 4_180_000, paid: 4_180_000, vendor: "In Phú Mỹ", due: "2026-11-25" },
  { category: "Xe hoa", title: "Xe 7 chỗ + hoa", side: "groom", estimate: 6_000_000, actual: null, paid: 0, vendor: "Xe hoa Bình Minh", due: "2026-12-19" },
  { category: "Nhẫn cưới", title: "Nhẫn vàng 18K", side: "groom", estimate: 15_000_000, actual: 14_200_000, paid: 14_200_000, due: "2026-12-01" },
];

export const DEMO_VN: DemoDataset = {
  market: "vn",
  slug: "minhkhoa-thuha",
  title: "Khoa & Hà",
  templateId: "vn-lich-son",
  // The vn-lich-son sample names this couple "Minh Khoa" and "Thu Hà"; the demo uses the short forms their friends
  // use and the bride's full name with her middle name, so none of this is the sample's text.
  content: {
    couple: {
      groom: { name: "Khoa", fullName: "Trần Minh Khoa" },
      bride: { name: "Hà", fullName: "Lê Thị Thu Hà" },
    },
    message: {
      title: "Thư mời của Khoa và Hà",
      body:
        "Chúng mình quen nhau từ năm hai đại học, qua bao mùa thi và những chuyến xe về quê ăn Tết.\n" +
        "Ngày về chung một nhà sẽ trọn vẹn hơn khi có ông bà, cô chú, thầy cô và bạn bè ở bên. Rất mong được đón mọi người.",
    },
    closing: "Rất hân hạnh được đón tiếp quý khách trong ngày vui của hai gia đình.",
  },
  weddingDay: "2026-12-19",
  events,
  guests,
  budget,
  tokenOf: makeTokenOf("demo-vn-"),
};
