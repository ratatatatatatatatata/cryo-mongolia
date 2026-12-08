(function () {
  'use strict';
  const copy = `
Арьс, судас болон биеийн дотоод бүтцийг 3D орчинд үзээрэй.	Explore the skin, blood vessels and internal anatomy in 3D.
Хүний биеийн интерактив 3D анатоми	Interactive 3D human anatomy
Чирж эргүүлнэ. Хоёр хуруугаар эсвэл хулганы дугуйгаар томруулна.	Drag to rotate. Pinch or scroll to zoom.
Ачаалахгүй бол загварын холбоосыг нээнэ үү.	If the viewer does not load, open the model link.
Дараагийн багцад 10% хөнгөлөлт	10% off your next package
Биеийн анализ 2 удаа үнэгүй · 2 сар дараалан авбал дараагийн сар ₮1,700,000	Two complimentary body analyses · after two consecutive months, the next month is ₮1,700,000
Арьсны оношилгоо + гэрийн арчилгааны зөвлөмж · дараагийн гоо сайхны багцад 10%	Skin assessment and home care guidance · 10% off your next beauty package
Нийт төлбөр	Total payment
Олон үйлчилгээ, олон цагаа сонгоод	Select multiple services and times,
нэг удаа нийлбэр дүнгээр төлнө.	then pay the combined total once.
Сонгосон бүх үйлчилгээний нийт дүн. Төлбөрийг төвийн ажилтан шалгаж баталгаажуулна.	Total for all selected services. A staff member will verify your payment.
Нэгдсэн захиалга илгээх →	Submit combined booking →
Таны захиалгын хүсэлт бүртгэгдлээ.	Your booking request has been received.
Хүсэлт бүртгэгдлээ	Booking request received
Одоогоор цаг, төлбөр баталгаажаагүй.	Your appointment and payment have not been confirmed yet.
Төлөвийг «Миний захиалга» хэсгээс шалгаарай.	Check the status in My bookings.
Захиалахын тулд нэвтэрнэ үү.	Sign in to book an appointment.
Хадгалалт баталгаажаагүй. Дахин цаг сонгохоос өмнө «Миний захиалга»-аа шалгана уу.	We could not verify the booking. Check My bookings before selecting another time.
Төлөлт бүртгэгдсэн	Payment recorded
Байгууллагын тооцоо хүлээгдэж байна	Organization payment pending
Үлдэгдэл	Balance due
Төлбөр, цагийг баталгаажуулахаар бид холбогдоно.	We will contact you to confirm payment and your appointment.
Нууцлалын бодлого — CRYO Mongolia	Privacy policy — CRYO Mongolia
Сүүлд шинэчилсэн: 2026 оны 9 сарын 30	Last updated: 30 September 2026
CRYO Mongolia нь хэрэглэгчийн хувийн мэдээллийг хүндэтгэж, зөвхөн үйлчилгээ үзүүлэх, цаг захиалга удирдах болон бүртгэлийн аюулгүй байдлыг хангахад шаардлагатай хэмжээнд боловсруулна.	CRYO Mongolia respects your personal information and processes it only as needed to provide services, manage appointments and keep accounts secure.
Бидний цуглуулах мэдээлэл	Information we collect
Нэр, и-мэйл хаяг, утасны дугаар болон нэвтрэх бүртгэлийн мэдээлэл;	Your name, email address, phone number and account information;
Facebook-ээр нэвтрэх үед таны зөвшөөрсөн нийтийн профайл, нэр болон и-мэйл хаяг;	The public profile, name and email address you permit us to access when signing in with Facebook;
Цаг захиалга, сонгосон үйлчилгээ, төхөөрөмж, багц болон төлбөрийн төлөв;	Appointments, selected services, equipment, packages and payment status;
Ажилтны эрхтэй хэрэглэгчийн ажлын хүрээнд бүртгэсэн борлуулалт, ээлж, ирцийн мэдээлэл;	Sales, shift and attendance records entered by authorised staff in the course of their work;
Системийн аюулгүй ажиллагаанд шаардлагатай session болон техникийн лог.	Session and technical logs needed for system security.
Мэдээллийг ашиглах зорилго	How we use information
Хэрэглэгчийг таних, бүртгэл үүсгэх болон нэвтрүүлэх;	To identify users, create accounts and enable sign-in;
Захиалгыг баталгаажуулах, давхцалгүй хуваарь үүсгэх;	To confirm appointments and prevent scheduling conflicts;
Хэрэглэгчид өөрийн захиалга, үйлчилгээний түүхийг харуулах;	To show users their own appointments and service history;
Үйлчилгээний байгууллагын тайлан, хяналт болон аюулгүй ажиллагааг хангах.	To support reporting, oversight and safe operation of the service.
Мэдээлэл хадгалалт ба дамжуулалт	Storage and sharing
Бүртгэл, захиалгын мэдээлэл Supabase дэд бүтцэд хадгалагдана. Facebook нэвтрэлтийн баталгаажуулалтыг Meta болон Supabase OAuth ашиглан гүйцэтгэнэ. Бид мэдээллийг худалдахгүй. Хуульд заасан тохиолдол эсвэл үйлчилгээний зайлшгүй дэд бүтэцээс бусад гуравдагч талд задруулахгүй.	Account and appointment information is stored on Supabase infrastructure. Facebook sign-in is authenticated through Meta and Supabase OAuth. We do not sell information. We do not disclose it to third parties except where required by law or necessary to provide the service infrastructure.
Хадгалах хугацаа ба таны эрх	Retention and your rights
Мэдээллийг үйлчилгээ үзүүлэх шаардлагатай хугацаанд, эсвэл хуульд заасан хадгалалтын хугацаанд хадгална. Та мэдээллээ харах, засуулах, устгуулах хүсэлт гаргаж болно. Устгах зааврыг	We keep information for as long as needed to provide services or as required by law. You may request access, correction or deletion. For deletion instructions, see
эндээс	this page
үзнэ үү.	.
И-мэйл:	Email:
Утас:	Phone:
Хаяг: ХУД, Гэрлүг Виста, 58-р байр	Address: Building 58, Gerlug Vista, Khan-Uul District
← Нүүр хуудас	← Home
Мэдээлэл устгуулах — CRYO Mongolia	Data deletion — CRYO Mongolia
Хэрэглэгчийн мэдээлэл устгуулах	Request deletion of your data
Та CRYO Mongolia бүртгэл болон түүнтэй холбоотой хувийн мэдээллээ устгуулах хүсэлт гаргах эрхтэй.	You have the right to request deletion of your CRYO Mongolia account and associated personal information.
Хүсэлт гаргах алхам	How to make a request
хаяг руу	with the subject
“Хэрэглэгчийн мэдээлэл устгуулах хүсэлт”	“Request to delete user data”
гэсэн гарчигтай и-мэйл илгээнэ.	to request deletion of your data.
Бүртгэлдээ ашигласан и-мэйл хаяг болон нэрээ бичнэ. Нууц үгээ хэзээ ч илгээхгүй.	Include the email address and name used for your account. Never send your password.
Бид бүртгэлийн эзэмшигчийг аюулгүй аргаар баталгаажуулж, хүсэлтийг хүлээн авснаа мэдэгдэнэ.	We will securely verify the account owner and acknowledge your request.
Баталгаажсан хүсэлтийг 30 хоногийн дотор гүйцэтгэж, үр дүнг и-мэйлээр мэдээлнэ.	Verified requests will be completed within 30 days, and we will email you the outcome.
Устгах мэдээлэл	Information to be deleted
Хэрэглэгчийн профайл, social login холбоос, захиалгын хувийн мэдээлэл болон хэрэглэгчтэй шууд холбогдох бусад өгөгдлийг устгана эсвэл нэргүйжүүлнэ. Санхүү, татвар, маргаан шийдвэрлэх зэрэг хуулиар хадгалах шаардлагатай мэдээллийг зөвхөн шаардагдах хугацаанд хязгаарлагдмал байдлаар хадгалж болно.	We will delete or anonymise your profile, social sign-in connections, personal booking information and other data directly linked to you. Information that must be kept for financial, tax, dispute-resolution or other legal requirements may be retained with restricted access for the required period only.
Facebook холбоосыг салгах	Disconnecting Facebook
Та Facebook-ийн Settings → Apps and Websites хэсгээс Cryo Mongolia аппын хандалтыг цуцалж болно. Энэ нь Facebook-ийн зөвшөөрлийг салгах боловч манай систем дэх мэдээллийг бүрэн устгахын тулд дээрх и-мэйл хүсэлтийг мөн илгээнэ үү.	You can revoke Cryo Mongolia’s access under Facebook Settings → Apps and Websites. This disconnects Facebook permissions. To delete information from our system as well, please also send the email request described above.
Хүлээгдэж буй	Pending
Баталгаажсан	Confirmed
Биелсэн	Completed
Цуцалсан	Cancelled
Цаг захиалахын тулд бүртгэлдээ нэвтэрнэ үү.	Please sign in to book a session.
Бүртгүүлэх	Register
Facebook-аар үргэлжлүүлэх	Continue with Facebook
эсвэл и-мэйлээр	or use email
Нууц үг	Password
Нууц үг харуулах	Show password
Нууц үг нуух	Hide password
Харах	Show
Нуух	Hide
Миний захиалга	My bookings
Ажилтны самбар	Staff dashboard
Админ самбар	Admin dashboard
Гарах	Sign out
Үйлчлүүлэгч	Customer
Үндсэн админ	Owner
Админ	Admin
Ажилтан	Staff
Бүртгэл үүслээ. И-мэйл баталгаажуулалт шаардвал шуудангаа шалгана уу.	Account created. Check your inbox if email confirmation is required.
Бүртгэлдээ нэвтэрч, цагаа захиална уу.	Sign in to your account to book a session.
Уншиж байна…	Loading…
Одоогоор захиалга алга байна.	You have no bookings yet.
Энэ захиалгыг цуцлах уу?	Cancel this booking?
Цуцлах	Cancel
Үйлчилгээний мэдээлэл татаж чадсангүй	Could not load the services
Төхөөрөмж болон огноогоо сонгоно уу.	Please choose a device and date.
Огноо сонгоно уу	Please choose a date
Цаг сонгоно уу	Please choose a time
Энэ үйлчилгээ, цаг аль хэдийн нэмэгдсэн байна	This service and time have already been added
Одоогоор үйлчилгээ нэмээгүй.	No services added yet.
Хасах	Remove
Дор хаяж нэг үйлчилгээ, цаг нэмнэ үү	Add at least one service and time
Захиалга баталгаажуулах →	Confirm booking →
Банкаа сонгоно уу	Please choose your bank
Захиалгын системтэй холбогдож чадсангүй	Could not connect to the booking system
Энэ цаг дөнгөж захиалагдлаа. Өөр цаг сонгоно уу.	This time was just booked. Please choose another time.
Захиалга хадгалахад алдаа гарлаа.	Could not save your booking.
Багцын эрхээр — админ үлдэгдлийг шалгана	Package booking — staff will verify your remaining sessions
Илгээхэд алдаа гарлаа. Утсаар холбогдоно уу.	Could not send your request. Please contact us by phone.
Таны хүсэлт амжилттай илгээгдлээ! Бид тантай удахгүй холбогдоно.	Your request has been sent. We will contact you shortly.
Ням	Sun
Дав	Mon
Мяг	Tue
Лха	Wed
Пүр	Thu
Баа	Fri
Бям	Sat
1-р	Jan
2-р	Feb
3-р	Mar
4-р	Apr
5-р	May
6-р	Jun
7-р	Jul
8-р	Aug
9-р	Sep
10-р	Oct
11-р	Nov
12-р	Dec
1 сар · 60–90 мин/ирэлт	1 month · 60–90 min/visit
1 сар · 20–22 удаа	1 month · 20–22 sessions
1 сар · Longevity VIP	1 month · Longevity VIP
3 долоо хоног	3 weeks
Нэвтрэх мэдээлэл буруу байна.	Incorrect email or password.
И-мэйл хаягаа эхлээд баталгаажуулна уу.	Please confirm your email address first.
Хүсэлт хэт олон байна. Түр хүлээгээд дахин оролдоно уу.	Too many requests. Please wait and try again.
Холболтын алдаа гарлаа. Дахин оролдоно уу.	A connection error occurred. Please try again.
Үйлдлийг гүйцэтгэж чадсангүй. Түр хүлээгээд дахин оролдоно уу.	Could not complete this action. Please wait and try again.
Энэ талбарыг бөглөнө үү.	Please fill in this field.
И-мэйл хаягаа зөв оруулна уу.	Please enter a valid email address.
Мэдээллээ шалгаад зөв оруулна уу.	Please check and correct this value.
Энэ и-мэйл хаягаар бүртгэл үүссэн байна.	An account already exists with this email address.
Нууц үг хамгийн багадаа 6 тэмдэгттэй байна.	Your password must contain at least 6 characters.
Facebook нэвтрэлт одоогоор ажиллахгүй байна. И-мэйлээр нэвтэрнэ үү.	Facebook sign-in is currently unavailable. Please use email instead.
Цуцалж чадсангүй. Түр хүлээгээд дахин оролдоно уу.	Could not cancel the booking. Please wait and try again.
Хэл сонгох	Choose language
Энэ төхөөрөмж тухайн хугацаанд захиалгатай	This device is already booked at this time
Багцын эрхээр	Using your package
₮100,000 (нийт нэг удаа)	₮100,000 (one deposit for all sessions)
Таны нэр, утас	Your name and phone number
Facebook-аар хурдан бүртгүүлээд цаг захиална уу.	Register quickly with Facebook to book a session.
facebook-аар хурдан бүртгүүлээд цаг захиална уу.	Register quickly with Facebook to book a session.
Нэвтрэх эсвэл бүртгүүлэх	Sign in or register
`;
  Object.assign(window.CryoPublicCopy, Object.fromEntries(copy.trim().split('\n').map(line => line.split('\t'))));
  // Existing English decorative copy also gets a Mongolian counterpart.
  window.CryoPublicEnglishSource = {
    'Premium Recovery & Wellness Center': 'Дээд зэрэглэлийн нөхөн сэргэлт, эрүүл мэндийн төв',
    'RECOVERY CENTER': 'НӨХӨН СЭРГЭЭХ ТӨВ',
    'Recovery Center': 'Нөхөн сэргээх төв',
    'RECOVERY': 'НӨХӨН СЭРГЭЛТ', 'WELLNESS': 'ЭРҮҮЛ МЭНД', 'LONGEVITY': 'ЭРҮҮЛ НАСЖИЛТ',
    'Feel the Cold, Feel Alive': 'Хүйтнийг мэдэрч, эрч хүчээр дүүр'
  };
})();
