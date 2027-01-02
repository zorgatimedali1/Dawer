import type { LoyaltyLocale } from './types';

export interface LoyaltyCopy {
  languageLabel: string;
  loading: string;
  checkingCard: string;
  notFoundTitle: string;
  notFoundBody: string;
  errorTitle: string;
  networkError: string;
  unexpectedError: string;
  retry: string;
  sessionExpiredNotice: string;

  loyaltyCard: string;
  joinHeading: (program: string) => string;
  welcomeStampBadge: string;
  rewardSummary: (target: number, reward: string) => string;
  firstNameLabel: string;
  firstNamePlaceholder: string;
  phoneLabel: string;
  phonePlaceholder: string;
  whatsappConsent: string;
  termsConsent: string;
  noAccountNote: string;
  returningHint: string;
  joinSubmit: string;
  joining: string;
  firstNameRequired: string;
  firstNameTooLong: string;
  phoneRequired: string;
  phoneInvalid: string;
  termsRequired: string;
  captchaRequired: string;
  captchaHint: string;
  phoneUnavailable: string;
  tooManyAttempts: string;
  captchaFailed: string;
  geofenceRequired: string;
  geofenceOutside: string;
  scanRequired: string;
  locationHint: string;
  geolocationUnavailable: string;
  validationError: string;
  genericError: string;
  sessionExpired: string;
  cardInactive: string;
  rewardExpired: string;
  noRewardReady: string;
  otpTitle: string;
  otpSentTo: (phoneMasked: string) => string;
  otpPurposeClaim: string;
  otpPurposeConsent: string;
  otpCodeLabel: string;
  otpCodePlaceholder: string;
  otpCodeInvalid: string;
  otpVerify: string;
  otpVerifying: string;
  otpResend: string;
  otpResending: string;
  otpResendSent: string;
  otpBack: string;
  otpExpired: string;
  otpInvalid: string;
  otpDeviceMismatch: string;
  verificationUnavailable: string;
  smsFailed: string;
  welcomePendingNotice: string;

  greeting: (name: string) => string;
  stampProgress: (balance: number, target: number) => string;
  stampsRemaining: (count: number) => string;
  stampAria: (index: number, target: number, filled: boolean) => string;
  rewardReadyTitle: string;
  rewardReadyBody: string;
  rewardExpiresAt: (date: string) => string;
  showCode: string;
  generatingCode: string;
  rewardLabel: string;
  earnButton: string;
  earning: string;
  earnHint: string;
  periodLimitTitle: string;
  periodLimitBody: (date: string) => string;
  archivedTitle: string;
  archivedBody: string;
  lifetimeStamps: (count: number) => string;
  refresh: string;
  refreshing: string;
  switchCard: string;
  switchCardTitle: string;
  switchCardBody: string;
  switchCardConfirm: string;
  switchCardCancel: string;
  stampAdded: string;
  rewardUnlocked: string;
  updateError: string;

  redemptionTitle: string;
  redemptionInstructions: string;
  codeLabel: string;
  copyCode: string;
  copied: string;
  copyFailed: string;
  codeExpiresIn: (time: string) => string;
  codeExpiredTitle: string;
  codeExpiredBody: string;
  newCode: string;
  rewardValidUntil: (date: string) => string;
}

const fr: LoyaltyCopy = {
  languageLabel: 'Langue',
  loading: 'Chargement de votre carte de fidélité…',
  checkingCard: 'Vérification de votre carte…',
  notFoundTitle: 'Programme introuvable',
  notFoundBody:
    "Ce programme de fidélité n'existe pas ou n'est plus actif. Vérifiez le QR code ou contactez le commerçant.",
  errorTitle: 'Impossible de charger la carte',
  networkError: 'Problème de connexion. Vérifiez votre réseau puis réessayez.',
  unexpectedError: 'Une erreur inattendue est survenue. Veuillez réessayer.',
  retry: 'Réessayer',
  sessionExpiredNotice:
    "Votre carte n'est plus valide sur cet appareil. Saisissez à nouveau vos informations pour la retrouver.",

  loyaltyCard: 'Carte de fidélité',
  joinHeading: (program) => `Rejoignez ${program}`,
  welcomeStampBadge: "1 tampon offert à l'inscription",
  rewardSummary: (target, reward) => `${target} tampons → ${reward}`,
  firstNameLabel: 'Prénom',
  firstNamePlaceholder: 'Ex. Amine',
  phoneLabel: 'Téléphone',
  phonePlaceholder: '+216 12 345 678',
  whatsappConsent: 'Je souhaite recevoir les offres et rappels par WhatsApp (facultatif).',
  termsConsent:
    'En continuant, vous acceptez que ce commerçant utilise votre prénom et téléphone pour gérer votre carte de fidélité.',
  noAccountNote: 'Aucun compte nécessaire — votre carte est liée à votre téléphone.',
  returningHint:
    'Déjà fidèle ? Saisissez le même numéro de téléphone pour retrouver votre carte.',
  joinSubmit: 'Obtenir ma carte',
  joining: 'Création de votre carte…',
  firstNameRequired: 'Le prénom est requis.',
  firstNameTooLong: 'Le prénom est trop long (60 caractères maximum).',
  phoneRequired: 'Le numéro de téléphone est requis.',
  phoneInvalid: 'Saisissez un numéro valide (8 chiffres ou format international +216…).',
  termsRequired:
    "Veuillez accepter l'utilisation de vos informations pour gérer votre carte de fidélité.",
  captchaRequired: 'Veuillez valider la vérification anti-robot.',
  captchaHint: 'Validez la vérification anti-robot ci-dessus pour continuer.',
  phoneUnavailable:
    "Ce numéro de téléphone n'est pas disponible pour l'inscription au programme de fidélité.",
  tooManyAttempts: 'Trop de tentatives. Patientez un instant puis réessayez.',
  captchaFailed: 'La vérification anti-robot a échoué. Veuillez réessayer.',
  geofenceRequired:
    'La localisation est requise pour ajouter un tampon depuis ce commerce.',
  geofenceOutside:
    'Vous devez être sur place chez le commerçant pour ajouter un tampon.',
  scanRequired: 'Scannez le QR code sur place pour ajouter un tampon.',
  locationHint: 'Votre position est vérifiée pour ajouter un tampon sur place.',
  geolocationUnavailable:
    "Activez la localisation de votre appareil pour ajouter un tampon depuis le commerce.",
  validationError: 'Veuillez vérifier les informations saisies.',
  genericError: 'Une erreur inattendue est survenue. Veuillez réessayer.',
  sessionExpired: 'Votre carte a expiré. Saisissez à nouveau vos informations.',
  cardInactive: "Cette carte de fidélité n'est plus active.",
  rewardExpired: 'Cette récompense a expiré.',
  noRewardReady: "Aucune récompense n'est prête pour le moment.",
  otpTitle: 'Vérifiez votre numéro',
  otpSentTo: (phoneMasked) => `Nous avons envoyé un code à 6 chiffres au ${phoneMasked}.`,
  otpPurposeClaim:
    'Ce numéro est déjà associé à une carte. Vérifiez-le pour retrouver votre carte.',
  otpPurposeConsent:
    'Vérifiez ce numéro pour mettre à jour vos préférences et retrouver votre carte.',
  otpCodeLabel: 'Code de vérification',
  otpCodePlaceholder: '123456',
  otpCodeInvalid: 'Entrez le code à 6 chiffres reçu par SMS.',
  otpVerify: 'Vérifier',
  otpVerifying: 'Vérification…',
  otpResend: 'Renvoyer le code',
  otpResending: 'Envoi…',
  otpResendSent: 'Un nouveau code a été envoyé.',
  otpBack: 'Modifier mes informations',
  otpExpired: 'Ce code a expiré. Demandez un nouveau code.',
  otpInvalid: 'Code de vérification invalide.',
  otpDeviceMismatch: 'Ce code a été demandé depuis un autre appareil. Demandez un nouveau code.',
  verificationUnavailable:
    'La vérification par SMS est momentanément indisponible. Réessayez plus tard.',
  smsFailed: "Impossible d'envoyer le SMS de vérification. Réessayez.",
  welcomePendingNotice:
    'Votre tampon de bienvenue sera ajouté lors de votre prochaine visite ou après vérification de votre numéro.',

  greeting: (name) => `Bonjour ${name}`,
  stampProgress: (balance, target) => `${balance} / ${target} tampons`,
  stampsRemaining: (count) =>
    count <= 0
      ? 'Dernière étape franchie !'
      : count === 1
        ? '1 tampon restant avant votre récompense'
        : `${count} tampons restants avant votre récompense`,
  stampAria: (index, target, filled) =>
    `Tampon ${index} sur ${target} : ${filled ? 'rempli' : 'vide'}`,
  rewardReadyTitle: 'Votre récompense est prête !',
  rewardReadyBody: 'Présentez votre carte au commerçant pour récupérer votre récompense.',
  rewardExpiresAt: (date) => `Valable jusqu'au ${date}`,
  showCode: 'Afficher mon code',
  generatingCode: 'Génération du code…',
  rewardLabel: 'Votre récompense',
  earnButton: 'Ajouter un tampon',
  earning: 'Ajout en cours…',
  earnHint: 'Ajoutez un tampon à chaque visite.',
  periodLimitTitle: 'Limite atteinte pour cette période',
  periodLimitBody: (date) =>
    `Vous avez atteint la limite de tampons pour cette période. Prochain tampon possible le ${date}.`,
  archivedTitle: 'Carte inactive',
  archivedBody:
    "Cette carte de fidélité n'est plus active. Contactez le commerçant pour plus d'informations.",
  lifetimeStamps: (count) =>
    count === 1 ? '1 tampon cumulé depuis le début' : `${count} tampons cumulés depuis le début`,
  refresh: 'Actualiser',
  refreshing: 'Actualisation…',
  switchCard: "Ce n'est pas vous ?",
  switchCardTitle: 'Changer de carte ?',
  switchCardBody:
    "La carte enregistrée sur cet appareil sera oubliée. Vous pourrez la retrouver en saisissant à nouveau votre téléphone.",
  switchCardConfirm: 'Changer de carte',
  switchCardCancel: 'Annuler',
  stampAdded: '+1 tampon ajouté !',
  rewardUnlocked: 'Bravo ! Votre récompense est débloquée !',
  updateError: 'Impossible de mettre à jour la carte. Veuillez réessayer.',

  redemptionTitle: 'Votre code de récompense',
  redemptionInstructions: 'Montrez ce code au commerçant pour récupérer votre récompense.',
  codeLabel: 'Code à présenter',
  copyCode: 'Copier le code',
  copied: 'Copié !',
  copyFailed: 'Copie impossible — sélectionnez le code manuellement.',
  codeExpiresIn: (time) => `Code valable encore ${time}`,
  codeExpiredTitle: 'Code expiré',
  codeExpiredBody:
    "Ce code n'est plus valable. Générez un nouveau code pour récupérer votre récompense.",
  newCode: 'Générer un nouveau code',
  rewardValidUntil: (date) => `Récompense valable jusqu'au ${date}`,
};

const en: LoyaltyCopy = {
  languageLabel: 'Language',
  loading: 'Loading your loyalty card…',
  checkingCard: 'Checking your card…',
  notFoundTitle: 'Program not found',
  notFoundBody:
    'This loyalty program does not exist or is no longer active. Check the QR code or contact the merchant.',
  errorTitle: 'Unable to load the card',
  networkError: 'Connection problem. Check your network and try again.',
  unexpectedError: 'An unexpected error occurred. Please try again.',
  retry: 'Retry',
  sessionExpiredNotice:
    'Your card is no longer valid on this device. Enter your details again to find it.',

  loyaltyCard: 'Loyalty card',
  joinHeading: (program) => `Join ${program}`,
  welcomeStampBadge: '1 welcome stamp on sign-up',
  rewardSummary: (target, reward) => `${target} stamps → ${reward}`,
  firstNameLabel: 'First name',
  firstNamePlaceholder: 'e.g. Amine',
  phoneLabel: 'Phone number',
  phonePlaceholder: '+216 12 345 678',
  whatsappConsent: 'I would like to receive offers and reminders on WhatsApp (optional).',
  termsConsent:
    'By continuing, you agree that this merchant may use your first name and phone number to manage your loyalty card.',
  noAccountNote: 'No account needed — your card is linked to your phone number.',
  returningHint: 'Already a member? Enter the same phone number to find your card.',
  joinSubmit: 'Get my card',
  joining: 'Creating your card…',
  firstNameRequired: 'First name is required.',
  firstNameTooLong: 'First name is too long (60 characters maximum).',
  phoneRequired: 'Phone number is required.',
  phoneInvalid: 'Enter a valid phone number (8 digits or international format +216…).',
  termsRequired:
    'Please agree to the use of your details to manage your loyalty card.',
  captchaRequired: 'Please complete the anti-robot verification.',
  captchaHint: 'Complete the verification above to continue.',
  phoneUnavailable: 'This phone number is not available for loyalty enrollment.',
  tooManyAttempts: 'Too many attempts. Please wait a moment and try again.',
  captchaFailed: 'Anti-robot verification failed. Please try again.',
  geofenceRequired:
    'Location access is required to add a stamp from this business.',
  geofenceOutside: 'You need to be at the venue to add a stamp.',
  scanRequired: 'Scan the QR code on site to add a stamp.',
  locationHint: 'Your location is checked when adding a stamp on site.',
  geolocationUnavailable:
    'Enable location access on your device to add a stamp from the business.',
  validationError: 'Please check the information you entered.',
  genericError: 'An unexpected error occurred. Please try again.',
  sessionExpired: 'Your card has expired. Please enter your details again.',
  cardInactive: 'This loyalty card is no longer active.',
  rewardExpired: 'This reward has expired.',
  noRewardReady: 'No reward is ready to redeem right now.',
  otpTitle: 'Verify your number',
  otpSentTo: (phoneMasked) => `We sent a 6-digit code to ${phoneMasked}.`,
  otpPurposeClaim:
    'This number is already linked to a card. Verify it to find your card again.',
  otpPurposeConsent:
    'Verify this number to update your preferences and find your card again.',
  otpCodeLabel: 'Verification code',
  otpCodePlaceholder: '123456',
  otpCodeInvalid: 'Enter the 6-digit code received by SMS.',
  otpVerify: 'Verify',
  otpVerifying: 'Verifying…',
  otpResend: 'Resend code',
  otpResending: 'Sending…',
  otpResendSent: 'A new code has been sent.',
  otpBack: 'Edit my details',
  otpExpired: 'This code has expired. Request a new code.',
  otpInvalid: 'Invalid verification code.',
  otpDeviceMismatch: 'This code was requested from another device. Request a new code.',
  verificationUnavailable:
    'SMS verification is temporarily unavailable. Please try again later.',
  smsFailed: 'Unable to send the verification SMS. Please try again.',
  welcomePendingNotice:
    'Your welcome stamp will be added on your next visit or once your number is verified.',

  greeting: (name) => `Hello ${name}`,
  stampProgress: (balance, target) => `${balance} / ${target} stamps`,
  stampsRemaining: (count) =>
    count <= 0
      ? 'Final step reached!'
      : count === 1
        ? '1 stamp left until your reward'
        : `${count} stamps left until your reward`,
  stampAria: (index, target, filled) =>
    `Stamp ${index} of ${target}: ${filled ? 'filled' : 'empty'}`,
  rewardReadyTitle: 'Your reward is ready!',
  rewardReadyBody: 'Show your card to the merchant to collect your reward.',
  rewardExpiresAt: (date) => `Valid until ${date}`,
  showCode: 'Show my code',
  generatingCode: 'Generating code…',
  rewardLabel: 'Your reward',
  earnButton: 'Add a stamp',
  earning: 'Adding…',
  earnHint: 'Add a stamp on each visit.',
  periodLimitTitle: 'Period limit reached',
  periodLimitBody: (date) =>
    `You have reached the stamp limit for this period. Next stamp available on ${date}.`,
  archivedTitle: 'Card inactive',
  archivedBody:
    'This loyalty card is no longer active. Contact the merchant for more information.',
  lifetimeStamps: (count) =>
    count === 1 ? '1 lifetime stamp' : `${count} lifetime stamps`,
  refresh: 'Refresh',
  refreshing: 'Refreshing…',
  switchCard: 'Not you?',
  switchCardTitle: 'Switch card?',
  switchCardBody:
    'The card saved on this device will be forgotten. You can find it again by entering your phone number.',
  switchCardConfirm: 'Switch card',
  switchCardCancel: 'Cancel',
  stampAdded: '+1 stamp added!',
  rewardUnlocked: 'Congratulations! Your reward is unlocked!',
  updateError: 'Unable to update the card. Please try again.',

  redemptionTitle: 'Your reward code',
  redemptionInstructions: 'Show this code to the merchant to collect your reward.',
  codeLabel: 'Code to show',
  copyCode: 'Copy code',
  copied: 'Copied!',
  copyFailed: 'Copy failed — select the code manually.',
  codeExpiresIn: (time) => `Code valid for another ${time}`,
  codeExpiredTitle: 'Code expired',
  codeExpiredBody: 'This code is no longer valid. Generate a new code to collect your reward.',
  newCode: 'Generate a new code',
  rewardValidUntil: (date) => `Reward valid until ${date}`,
};

const ar: LoyaltyCopy = {
  languageLabel: 'اللغة',
  loading: 'جارٍ تحميل بطاقة الولاء…',
  checkingCard: 'جارٍ التحقق من بطاقتك…',
  notFoundTitle: 'هذا البرنامج غير متوفر',
  notFoundBody:
    'برنامج الولاء هذا غير موجود أو لم يعد نشطًا. تحقّق من رمز QR أو تواصل مع التاجر.',
  errorTitle: 'تعذّر تحميل البطاقة',
  networkError: 'مشكلة في الاتصال. تحقّق من اتصالك بالإنترنت ثم أعد المحاولة.',
  unexpectedError: 'حدث خطأ غير متوقع. يرجى إعادة المحاولة.',
  retry: 'إعادة المحاولة',
  sessionExpiredNotice:
    'انتهت صلاحية بطاقتك على هذا الجهاز. أدخل معلوماتك من جديد لاستعادة بطاقتك.',

  loyaltyCard: 'بطاقة الولاء',
  joinHeading: (program) => `انضم إلى ${program}`,
  welcomeStampBadge: 'ختم ترحيبي مجاني عند أول تسجيل',
  rewardSummary: (target, reward) => `${target} أختام → ${reward}`,
  firstNameLabel: 'الاسم',
  firstNamePlaceholder: 'مثال: أمين',
  phoneLabel: 'رقم الهاتف',
  phonePlaceholder: '+216 12 345 678',
  whatsappConsent: 'أوافق على تلقّي العروض والتذكيرات عبر واتساب (اختياري).',
  termsConsent:
    'بالمتابعة، أنت توافق على أن يستخدم هذا التاجر اسمك ورقم هاتفك لإدارة بطاقة الولاء الخاصة بك.',
  noAccountNote: 'لا حاجة إلى حساب — بطاقتك مرتبطة برقم هاتفك.',
  returningHint: 'مسجّل من قبل؟ أدخل نفس رقم الهاتف لاستعادة بطاقتك.',
  joinSubmit: 'احصل على بطاقتي',
  joining: 'جارٍ إنشاء بطاقتك…',
  firstNameRequired: 'يرجى إدخال الاسم.',
  firstNameTooLong: 'الاسم طويل جدًا (60 حرفًا كحد أقصى).',
  phoneRequired: 'يرجى إدخال رقم الهاتف.',
  phoneInvalid: 'أدخل رقم هاتف صالحًا (8 أرقام أو صيغة دولية ‎+216…).',
  termsRequired: 'يرجى الموافقة على استخدام معلوماتك لإدارة بطاقة الولاء.',
  captchaRequired: 'يرجى إكمال التحقق الأمني.',
  captchaHint: 'أكمل التحقق الأمني أعلاه للمتابعة.',
  phoneUnavailable: 'رقم الهاتف هذا غير متاح للتسجيل في برنامج الولاء.',
  tooManyAttempts: 'محاولات كثيرة جدًا. يرجى الانتظار قليلًا ثم إعادة المحاولة.',
  captchaFailed: 'فشل التحقق الأمني. يرجى إعادة المحاولة.',
  geofenceRequired: 'يلزم السماح بالوصول إلى الموقع لإضافة ختم من هذا المتجر.',
  geofenceOutside: 'يجب أن تكون في موقع المتجر لإضافة ختم.',
  scanRequired: 'امسح رمز QR في المتجر لإضافة ختم.',
  locationHint: 'يتم التحقق من موقعك عند إضافة ختم في المكان.',
  geolocationUnavailable:
    'فعّل خدمة الموقع على جهازك لإضافة ختم من المتجر.',
  validationError: 'يرجى التحقق من المعلومات المدخلة.',
  genericError: 'حدث خطأ غير متوقع. يرجى إعادة المحاولة.',
  sessionExpired: 'انتهت صلاحية بطاقتك. يرجى إدخال معلوماتك من جديد.',
  cardInactive: 'بطاقة الولاء هذه لم تعد نشطة.',
  rewardExpired: 'انتهت صلاحية هذه المكافأة.',
  noRewardReady: 'لا توجد مكافأة جاهزة للاستلام حاليًا.',
  otpTitle: 'تحقّق من رقمك',
  otpSentTo: (phoneMasked) => `أرسلنا رمزًا مكوّنًا من 6 أرقام إلى ${phoneMasked}.`,
  otpPurposeClaim: 'هذا الرقم مرتبط ببطاقة بالفعل. تحقّق منه لاستعادة بطاقتك.',
  otpPurposeConsent: 'تحقّق من هذا الرقم لتحديث تفضيلاتك واستعادة بطاقتك.',
  otpCodeLabel: 'رمز التحقق',
  otpCodePlaceholder: '123456',
  otpCodeInvalid: 'أدخل الرمز المكوّن من 6 أرقام المرسل عبر الرسائل القصيرة.',
  otpVerify: 'تحقّق',
  otpVerifying: 'جارٍ التحقق…',
  otpResend: 'إعادة إرسال الرمز',
  otpResending: 'جارٍ الإرسال…',
  otpResendSent: 'تم إرسال رمز جديد.',
  otpBack: 'تعديل معلوماتي',
  otpExpired: 'انتهت صلاحية هذا الرمز. اطلب رمزًا جديدًا.',
  otpInvalid: 'رمز التحقق غير صالح.',
  otpDeviceMismatch: 'تم طلب هذا الرمز من جهاز آخر. اطلب رمزًا جديدًا.',
  verificationUnavailable:
    'التحقق عبر الرسائل القصيرة غير متاح مؤقتًا. يرجى إعادة المحاولة لاحقًا.',
  smsFailed: 'تعذّر إرسال رسالة التحقق. يرجى إعادة المحاولة.',
  welcomePendingNotice:
    'سيُضاف ختم الترحيب عند زيارتك القادمة أو بعد التحقق من رقمك.',

  greeting: (name) => `مرحبًا ${name}`,
  stampProgress: (balance, target) => `${balance} / ${target} أختام`,
  stampsRemaining: (count) =>
    count <= 0 ? 'لقد وصلت إلى الخطوة الأخيرة!' : `بقي ${count} ختمًا قبل مكافأتك`,
  stampAria: (index, target, filled) =>
    `الختم ${index} من ${target}: ${filled ? 'مملوء' : 'فارغ'}`,
  rewardReadyTitle: 'مكافأتك جاهزة!',
  rewardReadyBody: 'اعرض بطاقتك على التاجر لاستلام مكافأتك.',
  rewardExpiresAt: (date) => `صالحة حتى ${date}`,
  showCode: 'إظهار الرمز',
  generatingCode: 'جارٍ إنشاء الرمز…',
  rewardLabel: 'مكافأتك',
  earnButton: 'أضف ختمًا',
  earning: 'جارٍ الإضافة…',
  earnHint: 'أضف ختمًا بعد كل زيارة.',
  periodLimitTitle: 'تم بلوغ الحد الأقصى لهذه الفترة',
  periodLimitBody: (date) =>
    `لقد بلغت الحد الأقصى للأختام في هذه الفترة. الختم التالي متاح بدءًا من ${date}.`,
  archivedTitle: 'البطاقة غير نشطة',
  archivedBody: 'بطاقة الولاء هذه لم تعد نشطة. تواصل مع التاجر لمزيد من المعلومات.',
  lifetimeStamps: (count) => `المجموع: ${count} ختمًا منذ البداية`,
  refresh: 'تحديث',
  refreshing: 'جارٍ التحديث…',
  switchCard: 'لست أنت؟',
  switchCardTitle: 'تغيير البطاقة؟',
  switchCardBody:
    'سيتم نسيان البطاقة المحفوظة على هذا الجهاز. يمكنك استعادتها بإدخال رقم هاتفك من جديد.',
  switchCardConfirm: 'تغيير البطاقة',
  switchCardCancel: 'إلغاء',
  stampAdded: 'تمت إضافة ختم!',
  rewardUnlocked: 'رائع! لقد حصلت على مكافأتك!',
  updateError: 'تعذّر تحديث البطاقة. يرجى إعادة المحاولة.',

  redemptionTitle: 'رمز مكافأتك',
  redemptionInstructions: 'اعرض هذا الرمز على التاجر لاستلام مكافأتك.',
  codeLabel: 'الرمز الذي يجب عرضه',
  copyCode: 'نسخ الرمز',
  copied: 'تم النسخ!',
  copyFailed: 'تعذّر النسخ — حدّد الرمز وانسخه يدويًا.',
  codeExpiresIn: (time) => `الرمز صالح لمدة ${time}`,
  codeExpiredTitle: 'انتهت صلاحية الرمز',
  codeExpiredBody: 'لم يعد هذا الرمز صالحًا. أنشئ رمزًا جديدًا لاستلام مكافأتك.',
  newCode: 'إنشاء رمز جديد',
  rewardValidUntil: (date) => `المكافأة صالحة حتى ${date}`,
};

export const LOYALTY_COPY: Record<LoyaltyLocale, LoyaltyCopy> = {
  fr,
  en,
  'ar-TN': ar,
};

export function copyForLocale(locale: LoyaltyLocale): LoyaltyCopy {
  return LOYALTY_COPY[locale];
}

export function localeDirection(locale: LoyaltyLocale): 'ltr' | 'rtl' {
  return locale === 'ar-TN' ? 'rtl' : 'ltr';
}
