// 登录 / 注册页的文字(8 种语言)。没翻译的键自动用英文。
type T = Record<string, string>;

const en: T = {
  nick_label: "Public nickname", nick_ph: "Nickname (required)", nick_hint: "Everyone in live rooms sees this. 2–20 characters, one of a kind. Don't use your real name.", nick_prompt: "Pick a nickname to chat and send gifts",
  forgot: "Forgot password?", reset_title: "Reset password", reset_desc: "Enter the email you signed up with. We'll send you a 6-digit code.", reset_send: "Send reset code", reset_sent: "If {email} is registered, we've sent a 6-digit code. It's valid for {m} minutes.", new_pw: "New password (8+ characters, letters and numbers)", new_pw2: "Confirm new password", reset_submit: "Set new password", back_login: "Back to log in", reset_note: "After you reset, you'll be signed out on all other devices.",
  google: "Continue with Google", recommended: "Recommended", google_note: "Fastest — no password or email code needed",
  or_email: "or use email", pw_hint: "At least 8 characters, with letters and numbers", pw2: "Confirm password",
  pw_mismatch: "The two passwords don't match", pw_weak: "Weak", pw_ok: "OK", pw_strong: "Strong", show: "Show", hide: "Hide",
  invite: "Invite code (optional)", invite_from_link: "Your friend's invite code was filled in from the link",
  send_code: "Send verification code", code_sent: "We sent a 6-digit code to {email}. It's valid for {m} minutes.",
  code_spam: "Can't find it? Check your spam folder.", code_ph: "6-digit code", verify: "Verify & create account",
  resend: "Resend code", resend_in: "Resend in {s}s", change_email: "Change email",
  captcha_dev: "I'm human (dev mode)", captcha_missing: "Human verification isn't set up yet. Please try again later or contact support.",
  captcha_hint: "Please complete the human check", step: "Step {n} of 2",
};

const zhCN: T = {
  nick_label: "公开昵称", nick_ph: "昵称(必填)", nick_hint: "直播间里所有人都能看到。2–20 个字,不能和别人重复,建议不要用真名。", nick_prompt: "先取一个昵称,就能发言和送礼物",
  forgot: "忘记密码?", reset_title: "重设密码", reset_desc: "填写注册时用的邮箱,我们会发送 6 位验证码。", reset_send: "发送重设验证码", reset_sent: "如果 {email} 已注册,6 位验证码已经发出,{m} 分钟内有效。", new_pw: "新密码(至少 8 位,包含字母和数字)", new_pw2: "再次输入新密码", reset_submit: "设置新密码", back_login: "返回登录", reset_note: "重设后,其他设备上的登录会全部退出。",
  google: "使用 Google 继续", recommended: "推荐", google_note: "最快 —— 不用设密码,也不用邮箱验证码",
  or_email: "或使用邮箱", pw_hint: "至少 8 位,需同时包含字母和数字", pw2: "再次输入密码",
  pw_mismatch: "两次输入的密码不一致", pw_weak: "弱", pw_ok: "中", pw_strong: "强", show: "显示", hide: "隐藏",
  invite: "邀请码(选填)", invite_from_link: "已从好友的推广链接自动填入邀请码",
  send_code: "发送邮箱验证码", code_sent: "6 位验证码已发送到 {email},{m} 分钟内有效。",
  code_spam: "没收到?请看看垃圾邮件文件夹。", code_ph: "6 位验证码", verify: "验证并完成注册",
  resend: "重新发送", resend_in: "{s} 秒后可重发", change_email: "修改邮箱",
  captcha_dev: "我是真人(开发模式)", captcha_missing: "人机验证还没有配置好,请稍后再试或联系客服。",
  captcha_hint: "请先完成人机验证", step: "第 {n} 步 / 共 2 步",
};

const zhTW: T = {
  nick_label: "公開暱稱", nick_ph: "暱稱(必填)", nick_hint: "直播間裡所有人都看得到。2–20 個字,不能和別人重複,建議不要用真名。", nick_prompt: "先取一個暱稱,就能發言和送禮物",
  forgot: "忘記密碼?", reset_title: "重設密碼", reset_desc: "填寫註冊時用的信箱,我們會寄送 6 位驗證碼。", reset_send: "發送重設驗證碼", reset_sent: "如果 {email} 已註冊,6 位驗證碼已經寄出,{m} 分鐘內有效。", new_pw: "新密碼(至少 8 位,包含字母和數字)", new_pw2: "再次輸入新密碼", reset_submit: "設定新密碼", back_login: "返回登入", reset_note: "重設後,其他裝置上的登入會全部登出。",
  google: "使用 Google 繼續", recommended: "推薦", google_note: "最快 —— 不用設密碼,也不用信箱驗證碼",
  or_email: "或使用電子郵件", pw_hint: "至少 8 位,需同時包含字母和數字", pw2: "再次輸入密碼",
  pw_mismatch: "兩次輸入的密碼不一致", pw_weak: "弱", pw_ok: "中", pw_strong: "強", show: "顯示", hide: "隱藏",
  invite: "邀請碼(選填)", invite_from_link: "已從好友的推廣連結自動填入邀請碼",
  send_code: "發送信箱驗證碼", code_sent: "6 位驗證碼已寄到 {email},{m} 分鐘內有效。",
  code_spam: "沒收到?請看看垃圾郵件資料夾。", code_ph: "6 位驗證碼", verify: "驗證並完成註冊",
  resend: "重新發送", resend_in: "{s} 秒後可重發", change_email: "修改信箱",
  captcha_dev: "我是真人(開發模式)", captcha_missing: "人機驗證尚未設定,請稍後再試或聯絡客服。",
  captcha_hint: "請先完成人機驗證", step: "第 {n} 步 / 共 2 步",
};

const es: T = {
  nick_label: "Apodo público", nick_ph: "Apodo (obligatorio)", nick_hint: "Lo ve todo el mundo en los directos. De 2 a 20 caracteres y único. Mejor no uses tu nombre real.", nick_prompt: "Elige un apodo para chatear y enviar regalos",
  forgot: "¿Olvidaste tu contraseña?", reset_title: "Restablecer contraseña", reset_desc: "Escribe el correo con el que te registraste y te enviaremos un código de 6 dígitos.", reset_send: "Enviar código", reset_sent: "Si {email} está registrado, enviamos un código de 6 dígitos. Vale {m} minutos.", new_pw: "Nueva contraseña (8+ caracteres, letras y números)", new_pw2: "Confirmar nueva contraseña", reset_submit: "Guardar nueva contraseña", back_login: "Volver a iniciar sesión", reset_note: "Al restablecerla se cerrará la sesión en todos tus otros dispositivos.",
  google: "Continuar con Google", recommended: "Recomendado", google_note: "Lo más rápido: sin contraseña ni código por correo",
  or_email: "o usa tu correo", pw_hint: "Mínimo 8 caracteres, con letras y números", pw2: "Confirmar contraseña",
  pw_mismatch: "Las contraseñas no coinciden", pw_weak: "Débil", pw_ok: "Aceptable", pw_strong: "Fuerte", show: "Mostrar", hide: "Ocultar",
  invite: "Código de invitación (opcional)", invite_from_link: "El código de tu amigo se completó desde el enlace",
  send_code: "Enviar código de verificación", code_sent: "Enviamos un código de 6 dígitos a {email}. Vale {m} minutos.",
  code_spam: "¿No lo ves? Revisa la carpeta de spam.", code_ph: "Código de 6 dígitos", verify: "Verificar y crear cuenta",
  resend: "Reenviar código", resend_in: "Reenviar en {s}s", change_email: "Cambiar correo",
  captcha_dev: "Soy humano (modo desarrollo)", captcha_missing: "La verificación humana aún no está configurada. Inténtalo más tarde o contacta con soporte.",
  captcha_hint: "Completa la verificación humana", step: "Paso {n} de 2",
};

const ja: T = {
  nick_label: "公開ニックネーム", nick_ph: "ニックネーム(必須)", nick_hint: "ライブ配信の全員に表示されます。2〜20文字で、他の人と同じ名前は使えません。本名は避けましょう。", nick_prompt: "ニックネームを決めると、コメントやギフトができます",
  forgot: "パスワードをお忘れですか?", reset_title: "パスワードの再設定", reset_desc: "登録したメールアドレスを入力してください。6 桁のコードを送ります。", reset_send: "再設定コードを送信", reset_sent: "{email} が登録済みなら 6 桁のコードを送りました。{m} 分間有効です。", new_pw: "新しいパスワード(8 文字以上、英字と数字)", new_pw2: "新しいパスワード(確認)", reset_submit: "新しいパスワードを設定", back_login: "ログインに戻る", reset_note: "再設定すると、ほかの端末ではすべてログアウトされます。",
  google: "Google で続行", recommended: "おすすめ", google_note: "最速 — パスワードもメール認証コードも不要",
  or_email: "またはメールで", pw_hint: "8 文字以上、英字と数字を含めてください", pw2: "パスワード(確認)",
  pw_mismatch: "パスワードが一致しません", pw_weak: "弱い", pw_ok: "普通", pw_strong: "強い", show: "表示", hide: "隠す",
  invite: "招待コード(任意)", invite_from_link: "友だちの招待リンクからコードを入力しました",
  send_code: "認証コードを送信", code_sent: "{email} に 6 桁のコードを送りました。{m} 分間有効です。",
  code_spam: "届かない場合は迷惑メールフォルダをご確認ください。", code_ph: "6 桁のコード", verify: "認証して登録",
  resend: "再送信", resend_in: "{s} 秒後に再送信できます", change_email: "メールアドレスを変更",
  captcha_dev: "私は人間です(開発モード)", captcha_missing: "人間確認がまだ設定されていません。後でもう一度お試しいただくか、サポートへご連絡ください。",
  captcha_hint: "人間確認を完了してください", step: "ステップ {n} / 2",
};

const ko: T = {
  nick_label: "공개 닉네임", nick_ph: "닉네임(필수)", nick_hint: "라이브 방의 모든 사람에게 보여요. 2~20자, 다른 사람과 중복될 수 없어요. 실명은 피해 주세요.", nick_prompt: "닉네임을 정하면 채팅과 선물을 할 수 있어요",
  forgot: "비밀번호를 잊으셨나요?", reset_title: "비밀번호 재설정", reset_desc: "가입한 이메일을 입력하면 6자리 코드를 보내 드려요.", reset_send: "재설정 코드 보내기", reset_sent: "{email}이(가) 가입된 이메일이라면 6자리 코드를 보냈어요. {m}분 동안 유효합니다.", new_pw: "새 비밀번호(8자 이상, 영문과 숫자)", new_pw2: "새 비밀번호 확인", reset_submit: "새 비밀번호 설정", back_login: "로그인으로 돌아가기", reset_note: "재설정하면 다른 기기에서는 모두 로그아웃돼요.",
  google: "Google로 계속하기", recommended: "추천", google_note: "가장 빠름 — 비밀번호와 이메일 인증 코드가 필요 없어요",
  or_email: "또는 이메일로", pw_hint: "8자 이상, 영문과 숫자를 포함하세요", pw2: "비밀번호 확인",
  pw_mismatch: "비밀번호가 일치하지 않습니다", pw_weak: "약함", pw_ok: "보통", pw_strong: "강함", show: "보기", hide: "숨기기",
  invite: "초대 코드(선택)", invite_from_link: "친구의 초대 링크에서 코드가 자동 입력되었습니다",
  send_code: "인증 코드 보내기", code_sent: "{email}(으)로 6자리 코드를 보냈습니다. {m}분 동안 유효합니다.",
  code_spam: "메일이 없나요? 스팸함을 확인해 주세요.", code_ph: "6자리 코드", verify: "인증하고 가입하기",
  resend: "다시 보내기", resend_in: "{s}초 후 다시 보내기", change_email: "이메일 변경",
  captcha_dev: "사람입니다(개발 모드)", captcha_missing: "사람 확인이 아직 설정되지 않았습니다. 잠시 후 다시 시도하거나 고객센터에 문의하세요.",
  captcha_hint: "사람 확인을 완료해 주세요", step: "{n}/2단계",
};

const ar: T = {
  nick_label: "الاسم المستعار العلني", nick_ph: "الاسم المستعار (مطلوب)", nick_hint: "يراه كل من في غرف البث. من 2 إلى 20 حرفًا ولا يتكرر. يُفضّل ألا تستخدم اسمك الحقيقي.", nick_prompt: "اختر اسمًا مستعارًا للدردشة وإرسال الهدايا",
  forgot: "نسيت كلمة المرور؟", reset_title: "إعادة تعيين كلمة المرور", reset_desc: "أدخل البريد الذي سجّلت به وسنرسل لك رمزًا من 6 أرقام.", reset_send: "إرسال رمز إعادة التعيين", reset_sent: "إذا كان {email} مسجّلًا فقد أرسلنا رمزًا من 6 أرقام صالحًا لمدة {m} دقيقة.", new_pw: "كلمة مرور جديدة (8 أحرف على الأقل، حروف وأرقام)", new_pw2: "تأكيد كلمة المرور الجديدة", reset_submit: "تعيين كلمة المرور", back_login: "العودة لتسجيل الدخول", reset_note: "بعد إعادة التعيين سيتم تسجيل خروجك من جميع الأجهزة الأخرى.",
  google: "المتابعة باستخدام Google", recommended: "موصى به", google_note: "الأسرع — بلا كلمة مرور ولا رمز بريد",
  or_email: "أو استخدم البريد الإلكتروني", pw_hint: "8 أحرف على الأقل وتتضمن حروفًا وأرقامًا", pw2: "تأكيد كلمة المرور",
  pw_mismatch: "كلمتا المرور غير متطابقتين", pw_weak: "ضعيفة", pw_ok: "مقبولة", pw_strong: "قوية", show: "إظهار", hide: "إخفاء",
  invite: "رمز الدعوة (اختياري)", invite_from_link: "تمت تعبئة رمز صديقك من الرابط",
  send_code: "إرسال رمز التحقق", code_sent: "أرسلنا رمزًا من 6 أرقام إلى {email}. صالح لمدة {m} دقيقة.",
  code_spam: "لم يصلك؟ تحقق من مجلد الرسائل غير المرغوب فيها.", code_ph: "رمز من 6 أرقام", verify: "تحقق وأنشئ الحساب",
  resend: "إعادة الإرسال", resend_in: "إعادة الإرسال بعد {s} ث", change_email: "تغيير البريد",
  captcha_dev: "أنا إنسان (وضع التطوير)", captcha_missing: "لم يتم إعداد التحقق البشري بعد. حاول لاحقًا أو تواصل مع الدعم.",
  captcha_hint: "يرجى إكمال التحقق البشري", step: "الخطوة {n} من 2",
};

const hi: T = {
  nick_label: "सार्वजनिक उपनाम", nick_ph: "उपनाम (ज़रूरी)", nick_hint: "लाइव रूम में सबको दिखता है। 2–20 अक्षर, किसी और जैसा नहीं। असली नाम न रखें।", nick_prompt: "चैट करने और गिफ्ट भेजने के लिए उपनाम चुनें",
  forgot: "पासवर्ड भूल गए?", reset_title: "पासवर्ड रीसेट करें", reset_desc: "जिस ईमेल से साइन अप किया था वह डालें। हम 6 अंकों का कोड भेजेंगे।", reset_send: "रीसेट कोड भेजें", reset_sent: "अगर {email} पंजीकृत है, तो हमने 6 अंकों का कोड भेज दिया है। यह {m} मिनट तक मान्य है।", new_pw: "नया पासवर्ड (कम से कम 8 अक्षर, अक्षर और अंक)", new_pw2: "नए पासवर्ड की पुष्टि करें", reset_submit: "नया पासवर्ड सेट करें", back_login: "लॉग इन पर वापस जाएँ", reset_note: "रीसेट के बाद बाकी सभी डिवाइस से आप लॉग आउट हो जाएँगे।",
  google: "Google से जारी रखें", recommended: "सुझाया गया", google_note: "सबसे तेज़ — पासवर्ड या ईमेल कोड की ज़रूरत नहीं",
  or_email: "या ईमेल से", pw_hint: "कम से कम 8 अक्षर, अक्षर और अंक दोनों", pw2: "पासवर्ड की पुष्टि करें",
  pw_mismatch: "दोनों पासवर्ड मेल नहीं खाते", pw_weak: "कमज़ोर", pw_ok: "ठीक", pw_strong: "मज़बूत", show: "दिखाएँ", hide: "छिपाएँ",
  invite: "आमंत्रण कोड (वैकल्पिक)", invite_from_link: "आपके दोस्त का कोड लिंक से भर दिया गया है",
  send_code: "सत्यापन कोड भेजें", code_sent: "हमने {email} पर 6 अंकों का कोड भेजा है। यह {m} मिनट तक मान्य है।",
  code_spam: "नहीं मिला? स्पैम फ़ोल्डर देखें।", code_ph: "6 अंकों का कोड", verify: "सत्यापित करें और खाता बनाएँ",
  resend: "कोड फिर भेजें", resend_in: "{s} सेकंड में फिर भेजें", change_email: "ईमेल बदलें",
  captcha_dev: "मैं इंसान हूँ (डेव मोड)", captcha_missing: "मानव सत्यापन अभी सेट नहीं है। बाद में कोशिश करें या सहायता से संपर्क करें।",
  captcha_hint: "कृपया मानव सत्यापन पूरा करें", step: "चरण {n} / 2",
};

export const AUTH_TEXT: Record<string, T> = { en, "zh-CN": zhCN, "zh-TW": zhTW, es, ja, ko, ar, hi };

// 错误提示
const E: Record<string, T> = {
  en: {
    NICKNAME_REQUIRED: "Please choose a nickname first.", NICKNAME_INVALID: "Nicknames need 2–20 characters with at least one letter or number, and no @.", NICKNAME_TAKEN: "This nickname is already taken. Please try another.",
    INVALID_LOGIN: "Wrong email or password.", EMAIL_TAKEN: "This email is already registered. Please log in.",
    INVALID_EMAIL: "Please enter a valid email.", PASSWORD_WEAK: "Password needs at least 8 characters, including letters and numbers.",
    PASSWORD_MISMATCH: "The two passwords don't match.", CAPTCHA_FAILED: "Human verification failed. Please try again.",
    INVALID_INVITE_CODE: "This invite code doesn't exist. Check it or leave it empty.",
    CODE_INVALID: "Wrong code. {n} tries left.", CODE_EXPIRED: "The code has expired. Please request a new one.",
    CODE_LOCKED: "Too many wrong tries. Please request a new code.", CODE_TOO_SOON: "Please wait {s}s before requesting another code.",
    TOO_MANY_CODES: "Too many codes requested. Please try again in an hour.", MAIL_FAILED: "We couldn't send the email. Please try again later.",
    USE_GOOGLE_LOGIN: "This account was created with Google. Please use “Continue with Google”.",
    AGE_GATE_REQUIRED: "Please confirm you are 18+ first.", ACCOUNT_BANNED: "This account has been suspended.",
    EMAIL_SIGNUP_DISABLED: "Email sign-up is turned off. Please use Google.", REGION_BLOCKED: "Ai4Sex is not available in your region.",
    GOOGLE_FAILED: "Google sign-in failed. Please try again.", GOOGLE_CANCELLED: "Google sign-in was cancelled.",
    GOOGLE_STATE_INVALID: "The sign-in link expired. Please try again.", GOOGLE_DISABLED: "Google sign-in is turned off. Please use email.",
    GOOGLE_NOT_CONFIGURED: "Google sign-in isn't available yet. Please use email.", GOOGLE_EMAIL_UNVERIFIED: "Your Google email isn't verified. Please use another account.",
    RATE_LIMITED: "Too many attempts. Please wait a minute.",
  },
  "zh-CN": {
    NICKNAME_REQUIRED: "请先设置昵称。", NICKNAME_INVALID: "昵称要 2–20 个字,至少有一个文字或数字,不能带 @。", NICKNAME_TAKEN: "这个昵称已经有人用了,请换一个。",
    INVALID_LOGIN: "邮箱或密码错误。", EMAIL_TAKEN: "该邮箱已注册,请直接登录。",
    INVALID_EMAIL: "请输入有效的邮箱。", PASSWORD_WEAK: "密码至少 8 位,并且要同时包含字母和数字。",
    PASSWORD_MISMATCH: "两次输入的密码不一致。", CAPTCHA_FAILED: "人机验证没有通过,请重试。",
    INVALID_INVITE_CODE: "邀请码不存在,请检查或留空。",
    CODE_INVALID: "验证码不对,还可以再试 {n} 次。", CODE_EXPIRED: "验证码已过期,请重新获取。",
    CODE_LOCKED: "输错次数太多,请重新获取验证码。", CODE_TOO_SOON: "请 {s} 秒后再重新获取。",
    TOO_MANY_CODES: "获取验证码次数太多,请一小时后再试。", MAIL_FAILED: "邮件发送失败,请稍后再试。",
    USE_GOOGLE_LOGIN: "这个账号是用 Google 注册的,请点「使用 Google 继续」登录。",
    AGE_GATE_REQUIRED: "请先确认你已年满 18 岁。", ACCOUNT_BANNED: "该账号已被停用。",
    EMAIL_SIGNUP_DISABLED: "邮箱注册已关闭,请使用 Google。", REGION_BLOCKED: "你所在的地区暂不提供 Ai4Sex 服务。",
    GOOGLE_FAILED: "Google 登录失败,请重试。", GOOGLE_CANCELLED: "已取消 Google 登录。",
    GOOGLE_STATE_INVALID: "登录链接已失效,请重试。", GOOGLE_DISABLED: "Google 登录已关闭,请使用邮箱。",
    GOOGLE_NOT_CONFIGURED: "Google 登录暂未开通,请使用邮箱。", GOOGLE_EMAIL_UNVERIFIED: "你的 Google 邮箱未验证,请换一个账号。",
    RATE_LIMITED: "操作太频繁,请一分钟后再试。",
  },
  "zh-TW": {
    NICKNAME_REQUIRED: "請先設定暱稱。", NICKNAME_INVALID: "暱稱要 2–20 個字,至少有一個文字或數字,不能包含 @。", NICKNAME_TAKEN: "這個暱稱已經有人使用,請換一個。",
    INVALID_LOGIN: "電子郵件或密碼錯誤。", EMAIL_TAKEN: "此信箱已註冊,請直接登入。",
    INVALID_EMAIL: "請輸入有效的電子郵件。", PASSWORD_WEAK: "密碼至少 8 位,並且要同時包含字母和數字。",
    PASSWORD_MISMATCH: "兩次輸入的密碼不一致。", CAPTCHA_FAILED: "人機驗證未通過,請重試。",
    INVALID_INVITE_CODE: "邀請碼不存在,請檢查或留空。",
    CODE_INVALID: "驗證碼不對,還可以再試 {n} 次。", CODE_EXPIRED: "驗證碼已過期,請重新取得。",
    CODE_LOCKED: "輸錯次數太多,請重新取得驗證碼。", CODE_TOO_SOON: "請 {s} 秒後再重新取得。",
    TOO_MANY_CODES: "取得驗證碼次數太多,請一小時後再試。", MAIL_FAILED: "郵件發送失敗,請稍後再試。",
    USE_GOOGLE_LOGIN: "這個帳號是用 Google 註冊的,請點「使用 Google 繼續」登入。",
    AGE_GATE_REQUIRED: "請先確認你已年滿 18 歲。", ACCOUNT_BANNED: "此帳號已被停用。",
    EMAIL_SIGNUP_DISABLED: "信箱註冊已關閉,請使用 Google。", REGION_BLOCKED: "你所在的地區暫不提供 Ai4Sex 服務。",
    GOOGLE_FAILED: "Google 登入失敗,請重試。", GOOGLE_CANCELLED: "已取消 Google 登入。",
    GOOGLE_STATE_INVALID: "登入連結已失效,請重試。", GOOGLE_DISABLED: "Google 登入已關閉,請使用信箱。",
    GOOGLE_NOT_CONFIGURED: "Google 登入暫未開通,請使用信箱。", GOOGLE_EMAIL_UNVERIFIED: "你的 Google 信箱未驗證,請換一個帳號。",
    RATE_LIMITED: "操作太頻繁,請一分鐘後再試。",
  },
  es: {
    NICKNAME_REQUIRED: "Primero elige un apodo.", NICKNAME_INVALID: "El apodo debe tener de 2 a 20 caracteres, con al menos una letra o un número y sin @.", NICKNAME_TAKEN: "Ese apodo ya está en uso. Prueba con otro.",
    INVALID_LOGIN: "Correo o contraseña incorrectos.", EMAIL_TAKEN: "Este correo ya está registrado. Inicia sesión.",
    INVALID_EMAIL: "Introduce un correo válido.", PASSWORD_WEAK: "La contraseña necesita 8+ caracteres con letras y números.",
    PASSWORD_MISMATCH: "Las contraseñas no coinciden.", CAPTCHA_FAILED: "La verificación humana falló. Inténtalo de nuevo.",
    INVALID_INVITE_CODE: "Ese código de invitación no existe. Revísalo o déjalo vacío.",
    CODE_INVALID: "Código incorrecto. Te quedan {n} intentos.", CODE_EXPIRED: "El código caducó. Pide uno nuevo.",
    CODE_LOCKED: "Demasiados intentos. Pide un código nuevo.", CODE_TOO_SOON: "Espera {s}s para pedir otro código.",
    TOO_MANY_CODES: "Demasiados códigos solicitados. Inténtalo en una hora.", MAIL_FAILED: "No pudimos enviar el correo. Inténtalo más tarde.",
    GOOGLE_CANCELLED: "Has cancelado el acceso con Google.", GOOGLE_STATE_INVALID: "El enlace de acceso caducó. Inténtalo de nuevo.", GOOGLE_DISABLED: "El acceso con Google está desactivado. Usa tu correo.", GOOGLE_EMAIL_UNVERIFIED: "Tu correo de Google no está verificado. Usa otra cuenta.",
    USE_GOOGLE_LOGIN: "Esta cuenta se creó con Google. Usa «Continuar con Google».",
    AGE_GATE_REQUIRED: "Primero confirma que tienes 18+.", ACCOUNT_BANNED: "Esta cuenta está suspendida.",
    GOOGLE_FAILED: "Falló el acceso con Google. Inténtalo de nuevo.", GOOGLE_NOT_CONFIGURED: "El acceso con Google aún no está disponible. Usa tu correo.",
    RATE_LIMITED: "Demasiados intentos. Espera un minuto.",
  },
  ja: {
    NICKNAME_REQUIRED: "先にニックネームを設定してください。", NICKNAME_INVALID: "ニックネームは2〜20文字で、文字か数字を1つ以上含めてください。@ は使えません。", NICKNAME_TAKEN: "このニックネームはすでに使われています。別の名前にしてください。",
    INVALID_LOGIN: "メールアドレスまたはパスワードが違います。", EMAIL_TAKEN: "このメールアドレスは登録済みです。ログインしてください。",
    INVALID_EMAIL: "有効なメールアドレスを入力してください。", PASSWORD_WEAK: "パスワードは 8 文字以上で、英字と数字を含めてください。",
    PASSWORD_MISMATCH: "パスワードが一致しません。", CAPTCHA_FAILED: "人間確認に失敗しました。もう一度お試しください。",
    INVALID_INVITE_CODE: "この招待コードは存在しません。確認するか空欄にしてください。",
    CODE_INVALID: "コードが違います。あと {n} 回試せます。", CODE_EXPIRED: "コードの有効期限が切れました。再取得してください。",
    CODE_LOCKED: "間違いが多すぎます。コードを再取得してください。", CODE_TOO_SOON: "{s} 秒後に再取得できます。",
    ACCOUNT_BANNED: "このアカウントは停止されています。", GOOGLE_FAILED: "Google ログインに失敗しました。もう一度お試しください。", GOOGLE_CANCELLED: "Google ログインをキャンセルしました。", GOOGLE_STATE_INVALID: "ログインリンクの有効期限が切れました。もう一度お試しください。", GOOGLE_DISABLED: "Google ログインは現在使えません。メールをご利用ください。", GOOGLE_NOT_CONFIGURED: "Google ログインはまだ使えません。メールをご利用ください。", GOOGLE_EMAIL_UNVERIFIED: "Google のメールアドレスが未確認です。別のアカウントをお使いください。",
    USE_GOOGLE_LOGIN: "このアカウントは Google で作成されています。「Google で続行」を使ってください。",
    AGE_GATE_REQUIRED: "まず 18 歳以上であることを確認してください。", RATE_LIMITED: "操作が多すぎます。1 分後にお試しください。",
  },
  ko: {
    NICKNAME_REQUIRED: "먼저 닉네임을 설정해 주세요.", NICKNAME_INVALID: "닉네임은 2~20자이며 글자나 숫자가 하나 이상 있어야 하고 @는 쓸 수 없어요.", NICKNAME_TAKEN: "이미 사용 중인 닉네임이에요. 다른 닉네임을 입력해 주세요.",
    INVALID_LOGIN: "이메일 또는 비밀번호가 올바르지 않습니다.", EMAIL_TAKEN: "이미 가입된 이메일입니다. 로그인해 주세요.",
    INVALID_EMAIL: "올바른 이메일을 입력하세요.", PASSWORD_WEAK: "비밀번호는 8자 이상, 영문과 숫자를 포함해야 합니다.",
    PASSWORD_MISMATCH: "비밀번호가 일치하지 않습니다.", CAPTCHA_FAILED: "사람 확인에 실패했습니다. 다시 시도하세요.",
    INVALID_INVITE_CODE: "존재하지 않는 초대 코드입니다. 확인하거나 비워 두세요.",
    CODE_INVALID: "코드가 틀렸습니다. {n}번 더 시도할 수 있어요.", CODE_EXPIRED: "코드가 만료되었습니다. 새로 받아 주세요.",
    CODE_LOCKED: "너무 많이 틀렸습니다. 새 코드를 받아 주세요.", CODE_TOO_SOON: "{s}초 후 다시 요청하세요.",
    ACCOUNT_BANNED: "정지된 계정입니다.", GOOGLE_FAILED: "Google 로그인에 실패했습니다. 다시 시도해 주세요.", GOOGLE_CANCELLED: "Google 로그인을 취소했습니다.", GOOGLE_STATE_INVALID: "로그인 링크가 만료되었습니다. 다시 시도해 주세요.", GOOGLE_DISABLED: "Google 로그인이 꺼져 있습니다. 이메일을 이용해 주세요.", GOOGLE_NOT_CONFIGURED: "Google 로그인은 아직 사용할 수 없습니다. 이메일을 이용해 주세요.", GOOGLE_EMAIL_UNVERIFIED: "인증되지 않은 Google 이메일입니다. 다른 계정을 사용해 주세요.",
    USE_GOOGLE_LOGIN: "Google로 가입한 계정입니다. 'Google로 계속하기'를 이용하세요.",
    AGE_GATE_REQUIRED: "먼저 만 18세 이상임을 확인해 주세요.", RATE_LIMITED: "시도가 너무 많습니다. 1분 후 다시 시도하세요.",
  },
  ar: {
    NICKNAME_REQUIRED: "اختر اسمًا مستعارًا أولًا.", NICKNAME_INVALID: "الاسم المستعار من 2 إلى 20 حرفًا، وفيه حرف أو رقم واحد على الأقل، ومن دون @.", NICKNAME_TAKEN: "هذا الاسم المستعار مستخدم بالفعل. جرّب اسمًا آخر.",
    INVALID_LOGIN: "البريد أو كلمة المرور غير صحيحة.", EMAIL_TAKEN: "هذا البريد مسجّل بالفعل. يرجى تسجيل الدخول.",
    INVALID_EMAIL: "أدخل بريدًا إلكترونيًا صالحًا.", PASSWORD_WEAK: "كلمة المرور 8 أحرف على الأقل وتتضمن حروفًا وأرقامًا.",
    PASSWORD_MISMATCH: "كلمتا المرور غير متطابقتين.", CAPTCHA_FAILED: "فشل التحقق البشري. حاول مرة أخرى.",
    INVALID_INVITE_CODE: "رمز الدعوة غير موجود. تحقق منه أو اتركه فارغًا.",
    CODE_INVALID: "رمز خاطئ. تبقّى {n} محاولات.", CODE_EXPIRED: "انتهت صلاحية الرمز. اطلب رمزًا جديدًا.",
    CODE_LOCKED: "محاولات خاطئة كثيرة. اطلب رمزًا جديدًا.", CODE_TOO_SOON: "انتظر {s} ث قبل طلب رمز آخر.",
    ACCOUNT_BANNED: "هذا الحساب موقوف.", GOOGLE_FAILED: "فشل تسجيل الدخول عبر Google. حاول مرة أخرى.", GOOGLE_CANCELLED: "أُلغي تسجيل الدخول عبر Google.", GOOGLE_STATE_INVALID: "انتهت صلاحية رابط الدخول. حاول مرة أخرى.", GOOGLE_DISABLED: "تسجيل الدخول عبر Google متوقف. استخدم بريدك الإلكتروني.", GOOGLE_NOT_CONFIGURED: "تسجيل الدخول عبر Google غير متاح بعد. استخدم بريدك الإلكتروني.", GOOGLE_EMAIL_UNVERIFIED: "بريد Google الخاص بك غير موثّق. استخدم حسابًا آخر.",
    USE_GOOGLE_LOGIN: "أُنشئ هذا الحساب عبر Google. استخدم «المتابعة باستخدام Google».",
    AGE_GATE_REQUIRED: "يرجى تأكيد أن عمرك 18+ أولًا.", RATE_LIMITED: "محاولات كثيرة. انتظر دقيقة.",
  },
  hi: {
    NICKNAME_REQUIRED: "पहले एक उपनाम चुनें।", NICKNAME_INVALID: "उपनाम 2–20 अक्षर का हो, उसमें कम से कम एक अक्षर या अंक हो और @ न हो।", NICKNAME_TAKEN: "यह उपनाम पहले से लिया जा चुका है। कोई दूसरा चुनें।",
    INVALID_LOGIN: "ईमेल या पासवर्ड गलत है।", EMAIL_TAKEN: "यह ईमेल पहले से पंजीकृत है। कृपया लॉग इन करें।",
    INVALID_EMAIL: "कृपया सही ईमेल डालें।", PASSWORD_WEAK: "पासवर्ड कम से कम 8 अक्षर का हो और उसमें अक्षर व अंक दोनों हों।",
    PASSWORD_MISMATCH: "दोनों पासवर्ड मेल नहीं खाते।", CAPTCHA_FAILED: "मानव सत्यापन विफल रहा। फिर कोशिश करें।",
    INVALID_INVITE_CODE: "यह आमंत्रण कोड मौजूद नहीं है। जाँचें या खाली छोड़ दें।",
    CODE_INVALID: "कोड गलत है। {n} प्रयास बाकी।", CODE_EXPIRED: "कोड की अवधि समाप्त हो गई। नया कोड मँगाएँ।",
    CODE_LOCKED: "बहुत सारे गलत प्रयास। नया कोड मँगाएँ।", CODE_TOO_SOON: "दूसरा कोड मँगाने से पहले {s} सेकंड रुकें।",
    ACCOUNT_BANNED: "यह खाता निलंबित है।", GOOGLE_FAILED: "Google से लॉग इन नहीं हो सका। फिर कोशिश करें।", GOOGLE_CANCELLED: "Google लॉग इन रद्द कर दिया गया।", GOOGLE_STATE_INVALID: "लॉग इन लिंक की अवधि समाप्त हो गई। फिर कोशिश करें।", GOOGLE_DISABLED: "Google लॉग इन बंद है। ईमेल का उपयोग करें।", GOOGLE_NOT_CONFIGURED: "Google लॉग इन अभी उपलब्ध नहीं है। ईमेल का उपयोग करें।", GOOGLE_EMAIL_UNVERIFIED: "आपका Google ईमेल सत्यापित नहीं है। दूसरा खाता इस्तेमाल करें।",
    USE_GOOGLE_LOGIN: "यह खाता Google से बना है। “Google से जारी रखें” का उपयोग करें।",
    AGE_GATE_REQUIRED: "पहले पुष्टि करें कि आपकी उम्र 18+ है।", RATE_LIMITED: "बहुत सारे प्रयास। एक मिनट रुकें।",
  },
};

export function authT(locale: string, key: string, vars: Record<string, string | number> = {}) {
  const s = AUTH_TEXT[locale]?.[key] ?? en[key] ?? key;
  return s.replace(/\{(\w+)\}/g, (_, k) => String(vars[k] ?? ""));
}
export function authErr(locale: string, code: string, vars: Record<string, string | number> = {}): string | null {
  const s = E[locale]?.[code] ?? E.en![code];
  return s ? s.replace(/\{(\w+)\}/g, (_, k) => String(vars[k] ?? "")) : null;
}
