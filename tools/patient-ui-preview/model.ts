/** Cross-platform synthetic design model. No requests or persistence belong here. */
export type Group = "Account" | "Get started" | "Visit" | "Follow-up" | "Your account" | "Guardian & minor" | "Safety & recovery";
export type Mode = "existing-web" | "local-prototype" | "preview-only";
export type Step = "idle" | "pending" | "approved" | "booked" | "joined" | "ended";
export type Row = { label: string; value: string };
export type Screen = {
  key: string; id: string; title: string; group: Group; intro: string; mode: Mode;
  rows: readonly Row[]; next?: string; nextLabel?: string; action?: string;
  choices?: readonly string[]; liveWeb?: string; note?: string;
};
export const groups: readonly Group[] = ["Account","Get started","Visit","Follow-up","Your account","Guardian & minor","Safety & recovery"];

const row = (label:string,value:string):Row => ({label,value});
const account = (x: Omit<Screen,"group">):Screen => ({group:"Account",...x});
export const screens: readonly Screen[] = [
  account({key:"sign-in",id:"MED-AUTH-001",title:"Sign in",intro:"Pick up where you left off.",mode:"existing-web",liveWeb:"/sign-in",rows:[row("Account","Synthetic patient"),row("Security","Use a test account in the existing web flow.")],next:"dashboard",nextLabel:"Enter demo",note:"This button opens a preview; it does not authenticate."}),
  account({key:"create-account",id:"MED-AUTH-002",title:"Create account",intro:"Set up an account for your own care.",mode:"existing-web",liveWeb:"/create-account",rows:[row("Audience","Adult patient"),row("Email","patient@example.invalid")],next:"verify-email",nextLabel:"Preview email verification"}),
  account({key:"forgot-password",id:"MED-AUTH-003",title:"Forgot password",intro:"Request a password reset without revealing whether an account exists.",mode:"existing-web",liveWeb:"/forgot-password",rows:[row("Email","patient@example.invalid"),row("Inbox","No email will be sent by this preview.")],next:"reset-password",nextLabel:"View reset screen"}),
  account({key:"reset-password",id:"MED-AUTH-004",title:"Reset password",intro:"Choose a new password after following the reset link.",mode:"existing-web",liveWeb:"/reset-password",rows:[row("Link state","Example: valid reset link"),row("Password","Not collected in this preview")],next:"sign-in",nextLabel:"Back to sign in"}),
  account({key:"mfa-setup",id:"MED-AUTH-005",title:"Set up patient MFA",intro:"Add a second step to protect your account.",mode:"preview-only",rows:[row("Method","Authenticator app (design only)"),row("Recovery","Not yet available")],next:"mfa-challenge",nextLabel:"Open challenge preview",note:"Clinician MFA already exists separately. Patient enrolment is not enabled."}),
  account({key:"mfa-challenge",id:"MED-AUTH-006",title:"Verify a second factor",intro:"Confirm it’s you before a sensitive action.",mode:"preview-only",rows:[row("Example code","••••••"),row("Delivery","Not connected")],next:"account",nextLabel:"Return to account"}),
  account({key:"role-selection",id:"MED-AUTH-007",title:"Choose your access",intro:"This preview starts with the adult patient journey.",mode:"preview-only",rows:[row("Patient","Care for myself"),row("Other roles","Require a separate, approved flow")],next:"onboarding",nextLabel:"Continue as preview patient"}),
  account({key:"consent-center",id:"MED-AUTH-008",title:"Consent center",intro:"See what you’ve agreed to and what can be withdrawn.",mode:"preview-only",rows:[row("Consultation consent","Example: review before booking"),row("Shared access","Nobody in this demo")],next:"settings",nextLabel:"Back to settings",note:"The screen does not grant or revoke consent."}),
  account({key:"verify-email",id:"EXT-EMAIL",title:"Verify email",intro:"Email verification confirms access to your inbox; it is not identity approval.",mode:"existing-web",liveWeb:"/verify-email",rows:[row("Demo inbox","patient@example.invalid"),row("Link","Synthetic preview only")],next:"onboarding",nextLabel:"Continue to onboarding"}),
  account({key:"account",id:"EXT-ACCOUNT",title:"Your account",intro:"Review your access and account actions.",mode:"existing-web",liveWeb:"/account",rows:[row("Account","Demo patient"),row("Access","Personal workspace")],next:"settings",nextLabel:"View settings"}),
  {key:"onboarding",id:"MED-PAT-001",title:"Welcome to your care",group:"Get started",intro:"Set up the essentials first. You can return to your progress later.",mode:"preview-only",rows:[row("01 · Profile","Review basic details"),row("02 · Medical history","Preview what a clinician would see"),row("03 · Identity","Booking stays restricted until review")],next:"profile",nextLabel:"Review demo profile"},
  {key:"profile",id:"MED-PAT-002",title:"Profile setup",group:"Get started",intro:"Check the details your care team would use to identify and contact you.",mode:"preview-only",rows:[row("Name","Demo Patient"),row("Location","Example city"),row("Emergency contact","Not provided")],next:"history",nextLabel:"Continue to medical history",note:"No personal details are entered or saved."},
  {key:"history",id:"MED-PAT-003",title:"Medical history setup",group:"Get started",intro:"See the layout for medical history before sharing any information.",mode:"preview-only",rows:[row("Conditions","Not recorded in this demo"),row("Allergies","Not recorded in this demo"),row("Medications and surgeries","Not recorded in this demo")],next:"identity",nextLabel:"Continue to identity"},
  {key:"identity",id:"EXT-ID",title:"Identity review",group:"Get started",intro:"Review status is separate from email verification. It controls booking access.",mode:"local-prototype",liveWeb:"/appointments",rows:[row("Evidence","SYN-ID-DEMO0001"),row("Review owner","Assigned reviewer in the local fixture flow")],next:"dashboard",nextLabel:"Return to dashboard",action:"submit-id",note:"Use fictional references only. Never upload a government ID to this preview."},
  {key:"dashboard",id:"MED-PAT-004",title:"Your health dashboard",group:"Get started",intro:"See what needs your attention and what’s coming next.",mode:"existing-web",liveWeb:"/dashboard",rows:[row("First visit","General consultation"),row("Next action","Check readiness to book"),row("Follow-up","Shared here after clinician approval")],next:"availability",nextLabel:"Check appointment times"},
  {key:"symptoms",id:"MED-PAT-005",title:"Symptom intake",group:"Visit",intro:"Show how a patient could organise the reason for a visit.",mode:"preview-only",rows:[row("Reason for visit","Example: routine follow-up"),row("Onset and impact","To be collected only in an approved workflow")],choices:["Routine follow-up","General appointment"],next:"intake-review",nextLabel:"Preview intake review",note:"Not a triage service. This preview does not assess urgency or provide advice."},
  {key:"intake-review",id:"MED-PAT-006",title:"AI-assisted intake review",group:"Visit",intro:"Review what would be sent to the clinician. The clinician makes clinical decisions.",mode:"preview-only",rows:[row("Sample summary","Patient is requesting a routine follow-up."),row("AI processing","Not connected")],next:"consultation-type",nextLabel:"Choose a consultation type",note:"The sample is fixed text, not AI-generated advice or diagnosis."},
  {key:"consultation-type",id:"MED-PAT-007",title:"Choose consultation type",group:"Visit",intro:"See how care modes and availability can be presented.",mode:"preview-only",rows:[row("Pilot candidate","Routine adult consultation"),row("Other modes","Depend on clinical and operational approval")],choices:["Video preview","Audio preview"],next:"availability",nextLabel:"See example times"},
  {key:"availability",id:"MED-PAT-008",title:"Doctor availability",group:"Visit",intro:"Choose an example appointment time. All times shown are WAT.",mode:"existing-web",liveWeb:"/appointments",rows:[row("Care team","Demo clinician"),row("Time zone","Africa/Lagos · WAT")],choices:["Tuesday · 10:30 WAT","Wednesday · 14:00 WAT"],next:"booking",nextLabel:"Review selection"},
  {key:"booking",id:"MED-PAT-009",title:"Book consultation",group:"Visit",intro:"Review the example slot before making a mock booking.",mode:"existing-web",liveWeb:"/appointments",rows:[row("Appointment","Routine consultation"),row("Booking system","No appointment is created in this preview")],action:"book",next:"waiting-room",nextLabel:"View waiting room"},
  {key:"checkout",id:"MED-PAT-010",title:"Payment or benefit check",group:"Visit",intro:"See where a confirmed benefit or price would appear before payment.",mode:"preview-only",rows:[row("Amount due","Not calculated"),row("Coverage","Not verified"),row("Payment","Disabled in this preview")],next:"booking",nextLabel:"Back to booking",note:"No card data or charges."},
  {key:"waiting-room",id:"MED-PAT-011",title:"Waiting room",group:"Visit",intro:"See the last confirmed appointment state before joining.",mode:"preview-only",rows:[row("Queue","No live queue in this preview"),row("Audio and video","No camera or microphone access")],next:"live-visit",nextLabel:"View consultation preview"},
  {key:"live-visit",id:"MED-PAT-012",title:"Live consultation",group:"Visit",intro:"Rehearse joining and ending a visit without accessing your camera.",mode:"local-prototype",liveWeb:"/appointments",rows:[row("Participant","Demo clinician"),row("Transport","Simulated in this preview")],action:"video",next:"summary",nextLabel:"See sample follow-up",note:"Ending media never completes or signs a visit."},
  {key:"summary",id:"MED-PAT-013",title:"Consultation summary",group:"Follow-up",intro:"See what a clinician-approved follow-up looks like.",mode:"existing-web",liveWeb:"/appointments",rows:[row("Summary","Example: follow-up discussed"),row("Next steps","Sample text only; no clinical advice"),row("Visibility","Private clinician notes are not shown")],next:"records",nextLabel:"View records preview"},
  {key:"prescriptions",id:"MED-PAT-014",title:"Prescriptions",group:"Follow-up",intro:"See where a signed prescription and its instructions would appear.",mode:"preview-only",rows:[row("Prescription","No prescription in this preview"),row("Pharmacy","No order routed")],next:"provider-options",nextLabel:"See provider options preview"},
  {key:"lab-requests",id:"MED-PAT-015",title:"Lab requests",group:"Follow-up",intro:"See where a clinician’s signed test request and status are displayed.",mode:"preview-only",rows:[row("Request","No live lab request"),row("Sample collection","Not scheduled")],next:"book-lab",nextLabel:"See lab scheduling preview"},
  {key:"book-lab",id:"MED-PAT-016",title:"Book a lab test",group:"Follow-up",intro:"Review how a patient could choose an approved collection option.",mode:"preview-only",rows:[row("Lab partner","Not assigned"),row("Times","No live availability")],choices:["Collection center preview","Home collection preview"],next:"lab-requests",nextLabel:"Back to requests"},
  {key:"fulfillment",id:"MED-PAT-017",title:"Medication fulfillment",group:"Follow-up",intro:"See how an authorized order would move from approval to fulfillment.",mode:"preview-only",rows:[row("Order","No paid order in this preview"),row("Pickup or delivery","Unavailable without verified order access")],next:"prescriptions",nextLabel:"Back to prescriptions"},
  {key:"records",id:"MED-PAT-018",title:"Medical records",group:"Follow-up",intro:"View the layout for information shared with the patient.",mode:"preview-only",rows:[row("Consultations","One example follow-up"),row("Prescriptions and labs","No records in this preview")],next:"summary",nextLabel:"View example summary"},
  {key:"care-team",id:"MED-PAT-019",title:"Care team",group:"Your account",intro:"See who is involved in your care and what access they have.",mode:"preview-only",rows:[row("Care team member","Demo clinician"),row("Delegated access","None in this preview")],next:"consent-center",nextLabel:"Open consent preview"},
  {key:"notifications",id:"MED-PAT-020",title:"Notifications",group:"Your account",intro:"Find appointment and follow-up updates in one place.",mode:"existing-web",liveWeb:"/dashboard",rows:[row("Example notification","Your appointment is ready for review"),row("Delivery","No real email, text or push sent")],action:"read",next:"dashboard",nextLabel:"Back to dashboard"},
  {key:"support",id:"MED-PAT-021",title:"Support and complaints",group:"Your account",intro:"Choose the category that best matches your issue.",mode:"preview-only",rows:[row("Support request","No ticket is opened by this preview"),row("Urgent needs","Do not use this preview to request urgent help")],choices:["Account access","Appointment issue","Clinical complaint"],next:"account",nextLabel:"Back to account"},
  {key:"settings",id:"MED-PAT-022",title:"Patient settings",group:"Your account",intro:"See the controls for account security, preferences and data requests.",mode:"preview-only",rows:[row("Preferences","View only"),row("Account security","Patient MFA not enabled"),row("Data access","No export requested")],next:"mfa-setup",nextLabel:"Preview security setup"},
  {key:"provider-options",id:"PAGE-PAT-PROVIDERS",title:"Provider options",group:"Follow-up",intro:"Before payment, only a permitted provider display name should be visible.",mode:"preview-only",rows:[row("Display name","Example Partner"),row("Details","Hidden until authorized for the exact order")],next:"fulfillment",nextLabel:"View fulfillment preview"},
{"id":"PAGE-EMERGENCY","key":"emergency","title":"Emergency guidance","group":"Safety & recovery","intro":"Do not wait for sign-in, payment or appointment approval to seek emergency help. This demo cannot assess you or contact anyone.","mode":"preview-only","rows":[]},
{"id":"MED-HSP-003","key":"specialist-directory","title":"Specialist directory","group":"Follow-up","intro":"Browse fictional specialist options after referral. No actual providers are listed.","mode":"preview-only","rows":[]},
{"id":"MED-HSP-004","key":"specialist-profile","title":"Specialist profile","group":"Follow-up","intro":"Review a fictional specialist’s scope and sample consultation options.","mode":"preview-only","rows":[]},
{"id":"MED-HSP-005","key":"specialist-booking","title":"Specialist booking","group":"Follow-up","intro":"Review the referral, consent and sample slot before confirming.","mode":"preview-only","rows":[]},
{"id":"PAGE-PAT-FULFILMENT","key":"authorized-fulfillment","title":"Authorized fulfillment","group":"Follow-up","intro":"Collection details are available only for an exact paid order with matching patient and organization authorization.","mode":"preview-only","rows":[]},
{"id":"FLOW-JRN-001-RECOVERY","key":"visit-recovery","title":"Visit recovery","group":"Safety & recovery","intro":"Review a disruption without marking the consultation complete.","mode":"preview-only","rows":[]},
{"id":"FLOW-JRN-015","key":"payment-recovery","title":"Payment and refunds","group":"Safety & recovery","intro":"Check how an exact order would behave across payment and refund states.","mode":"preview-only","rows":[]},
{"id":"FLOW-JRN-017","key":"account-recovery","title":"Account and device recovery","group":"Safety & recovery","intro":"Recover the same fictional account without creating another patient identity.","mode":"preview-only","rows":[]},
{"id":"FLOW-JRN-009-RESULT","key":"result-detail","title":"Lab result detail","group":"Follow-up","intro":"See sealed, verified, corrected and critical-result states without a clinical interpretation.","mode":"preview-only","rows":[]},
{"id":"FLOW-JRN-016","key":"complaint-status","title":"Complaint status","group":"Safety & recovery","intro":"Follow a fictional case without reopening another person’s report.","mode":"preview-only","rows":[]},
{"id":"FLOW-JRN-002-004","key":"care-invitation","title":"Care and funding invitation","group":"Your account","intro":"An invitation does not give a payer access to clinical records.","mode":"preview-only","rows":[]},
{"id":"MED-MIN-001","key":"guardian-dashboard","title":"Guardian dashboard","group":"Guardian & minor","intro":"Review an invented dependent and choose a guardian access scenario.","mode":"preview-only","rows":[]},
{"id":"MED-MIN-002","key":"add-dependent","title":"Add dependent","group":"Guardian & minor","intro":"Create an invented dependent slot without linking any real identity.","mode":"preview-only","rows":[]},
{"id":"MED-MIN-003","key":"minor-profile","title":"Minor profile setup","group":"Guardian & minor","intro":"Review age group, school and emergency fields without entering identifiers.","mode":"preview-only","rows":[]},
{"id":"MED-MIN-004","key":"minor-consent","title":"Guardian consent","group":"Guardian & minor","intro":"A funding role does not grant authority to consent to care.","mode":"preview-only","rows":[]},
{"id":"MED-MIN-005","key":"adolescent-welcome","title":"Adolescent welcome","group":"Guardian & minor","intro":"See rights, privacy and a plain-language explanation before assent.","mode":"preview-only","rows":[]},
{"id":"MED-MIN-006","key":"adolescent-assent","title":"Adolescent assent","group":"Guardian & minor","intro":"Assent is separate from a guardian consent decision.","mode":"preview-only","rows":[]},
{"id":"MED-MIN-007","key":"adolescent-privacy","title":"Adolescent privacy settings","group":"Guardian & minor","intro":"Preview who can see permitted information; private adolescent entries are not exposed.","mode":"preview-only","rows":[]},
{"id":"MED-MIN-008","key":"pediatric-intake","title":"Pediatric symptom intake","group":"Guardian & minor","intro":"Choose fictional scenarios only. This is not a diagnostic or triage tool.","mode":"preview-only","rows":[]},
{"id":"MED-MIN-009","key":"minor-emergency","title":"Pediatric emergency warning","group":"Guardian & minor","intro":"In immediate danger, contact local emergency services now. Do not wait for guardian verification or payment. This demo cannot contact or dispatch help.","mode":"preview-only","rows":[]},
{"id":"MED-MIN-010","key":"pediatric-booking","title":"Pediatric consult booking","group":"Guardian & minor","intro":"The fictional guardian must be verified and provide consent; adolescent assent is separate.","mode":"preview-only","rows":[]},
{"id":"MED-MIN-011","key":"pediatric-waiting","title":"Pediatric waiting room","group":"Guardian & minor","intro":"The demo visit requires a present guardian. No camera or microphone is used.","mode":"preview-only","rows":[]},
{"id":"MED-MIN-012","key":"pediatric-live","title":"Pediatric live consultation","group":"Guardian & minor","intro":"Practice joining, recovering or ending the simulated call. Ending the call never signs a summary.","mode":"preview-only","rows":[]},
{"id":"MED-MIN-013","key":"pediatric-summary","title":"Pediatric consultation summary","group":"Guardian & minor","intro":"Parent-facing content appears only after a separate simulated clinician release.","mode":"preview-only","rows":[]},
{"id":"MED-MIN-014","key":"minor-prescriptions","title":"Child prescription instructions","group":"Guardian & minor","intro":"No medications or dosing are supplied by this demo.","mode":"preview-only","rows":[]},
{"id":"MED-MIN-015","key":"minor-labs","title":"Child lab requests","group":"Guardian & minor","intro":"Example orders, scheduling and release status only.","mode":"preview-only","rows":[]},
{"id":"MED-MIN-016","key":"minor-immunizations","title":"Immunization record","group":"Guardian & minor","intro":"See the record layout, not advice or a recommended vaccination schedule.","mode":"preview-only","rows":[]},
{"id":"MED-MIN-017","key":"minor-growth","title":"Growth and vitals chart","group":"Guardian & minor","intro":"Inspect a fictional timeline. No medical thresholds or interpretations are shown.","mode":"preview-only","rows":[]},
{"id":"MED-MIN-018","key":"minor-school","title":"School health records","group":"Guardian & minor","intro":"School and guardian access are different. Nothing is sent to a school.","mode":"preview-only","rows":[]},
{"id":"MED-MIN-019","key":"minor-care-partners","title":"Minor care partner access","group":"Guardian & minor","intro":"Sharing care tasks does not grant clinical access.","mode":"preview-only","rows":[]},
{"id":"MED-MIN-020","key":"minor-safeguarding","title":"Safeguarding alert","group":"Guardian & minor","intro":"If there is immediate danger, contact local emergency services. Do not put identifiable information in this demo.","mode":"preview-only","rows":[]},
{"id":"MED-MIN-021","key":"minor-care-summary","title":"Guardian care summary","group":"Guardian & minor","intro":"See a minimum-necessary summary only with the required fictional authority.","mode":"preview-only","rows":[]},
{"id":"MED-MIN-022","key":"minor-access-audit","title":"Minor access audit","group":"Guardian & minor","intro":"The audit shows events and allowed scope, not private child content.","mode":"preview-only","rows":[]}
];

export type PreviewState = {
  identity:"not-started"|"pending"|"approved"; slot:string | null;
  appointment:"none"|"booked"; signal:"idle"|"waiting"|"connected"|"ended"|"interrupted"|"audio-only";
  read:boolean;
};
export const initial:PreviewState={ identity:"not-started", slot:null, appointment:"none", signal:"idle", read:false };
export const findScreen=(key:string) => screens.find(screen=>screen.key===key);
export const journey = ["create-account","verify-email","onboarding","profile","history","identity","consent-center","availability","checkout","booking","waiting-room","live-visit","summary"] as const;
export const choiceKeys = ["symptoms","consultation-type","availability","book-lab","support"] as const;
export function actionLabel(screen:Screen,state:PreviewState) {
  if(screen.action==="submit-id") {
    return state.identity==="not-started"?"Submit fictional reference":state.identity==="pending"?"Simulate reviewer approval":null;
  }
  if(screen.action==="book") return state.appointment==="booked"?null:"Confirm demo booking";
  if(screen.action==="video") return ["idle","ended","interrupted"].includes(state.signal)?"Join simulated visit":state.signal==="waiting"?"Simulate connection":"End simulated video";
  if(screen.action==="read") return state.read?null:"Mark sample as read";
  return null;
}
export function applyAction(screen:Screen,state:PreviewState):{state:PreviewState; message:string} {
  const done=(next:PreviewState,message:string) => ({state:next,message});
  switch(screen.action) {
    case "submit-id":
      if(state.identity==="not-started") return done({...state,identity:"pending"},"Fictional reference submitted in this preview.");
      if(state.identity==="pending") return done({...state,identity:"approved"},"Approval simulated. Demo booking is now available.");
      return done(state,"Demo approval is already complete.");
    case "book":
      if(state.identity!=="approved") return done(state,"Complete the demo identity review before booking.");
      if(!state.slot) return done(state,"Choose an example time in Doctor availability first.");
      if(state.appointment==="booked") return done(state,"This demo appointment is already booked.");
      return done({...state,appointment:"booked"},"Demo appointment booked. No real appointment was created.");
    case "video":
      if(state.appointment!=="booked") return done(state,"Book a demo appointment before joining.");
      if(state.signal==="idle" || state.signal==="ended") return done({...state,signal:"waiting"},"Opened the simulated waiting state.");
      if(state.signal==="waiting") return done({...state,signal:"connected"},"Connection simulated. No camera or microphone was used.");
      return done({...state,signal:"ended"},"Video ended. This did not sign or complete the visit.");
    case "read": return done({...state,read:true},"Sample notification marked as read.");
    default: return done(state,"Preview only.");
  }
}
export function statusFor(screen:Screen,state:PreviewState):string|null {
  if(screen.key==="identity") return {"not-started":"Not submitted",pending:"Pending review",approved:"Approved in demo"}[state.identity];
  if(screen.key==="availability" || screen.key==="booking") return state.appointment==="booked"?"Booked in demo":state.slot??"No time selected";
  if(screen.key==="waiting-room") return state.appointment==="booked"?"Ready for demo check-in":"No demo booking yet";
  if(screen.key==="live-visit") return {idle:"Not joined",waiting:"Waiting",connected:"Connected in demo",ended:"Video ended",interrupted:"Connection interrupted", "audio-only":"Audio-only in demo"}[state.signal];
  if(screen.key==="notifications") return state.read?"Read":"Unread";
  return null;
}

export type FieldKind = "text"|"email"|"password"|"code"|"multiline"|"select"|"check";
export type Field = {name:string;label:string;kind:FieldKind;required?:boolean;hint?:string;options?:readonly string[];placeholder?:string};
export type Form = {heading:string; fields:readonly Field[]; primary:string; links?:readonly {key:string;label:string}[]; help?:string};
const field=(name:string,label:string,kind:FieldKind="text",required=true,hint?:string):Field=>({name,label,kind,required,hint});
const select=(name:string,label:string,options:readonly string[],required=true):Field=>({name,label,kind:"select",options,required});
const check=(name:string,label:string,required=false):Field=>({name,label,kind:"check",required});
const link=(key:string,label:string)=>({key,label});
const fakeEmail=()=>field("email","Demo email address","email",true,"Use an address ending in @example.invalid or @example.test.");
const fakePass=(name="password",label="Demo password")=>field(name,label,"password",true,"Invent at least eight characters. Never reuse a real password.");
const fixtureCode=(label="Demo verification code")=>field("code",label,"code",true,"Enter the example code 123456; no message is sent.");
export const forms:Record<string,Form>={
  "sign-in":{heading:"Sign in to the demo",fields:[fakeEmail(),fakePass()],primary:"Sign in",links:[link("forgot-password","Forgot password?"),link("create-account","Create an account")]},
  "create-account":{heading:"Create your patient account",fields:[field("name","Full name","text",true,"Use an invented name."),fakeEmail(),fakePass(),fakePass("confirm","Confirm demo password"),check("adult","I’m using a fictional adult patient for this demo",true)],primary:"Create demo account",links:[link("sign-in","Already have an account? Sign in")]},
  "forgot-password":{heading:"Request a reset link",fields:[fakeEmail()],primary:"Request demo reset",links:[link("sign-in","Back to sign in"),link("account-recovery","Lost device or expired link")]},
  "reset-password":{heading:"Choose a new password",fields:[fixtureCode("Demo reset code"),fakePass("password","New demo password"),fakePass("confirm","Confirm new demo password")],primary:"Reset demo password",links:[link("forgot-password","Request another reset")]},
  "mfa-setup":{heading:"Set up a demonstration second factor",fields:[select("method","Verification method",["Authenticator app (demo)"]),fixtureCode("Authenticator demo code")],primary:"Enable demo MFA",links:[link("settings","Back to settings")]},
  "mfa-challenge":{heading:"Enter your verification code",fields:[fixtureCode("Six-digit demo code")],primary:"Verify demo code",links:[link("mfa-setup","Review demo MFA setup")]},
  "role-selection":{heading:"Choose your access",fields:[select("role","Use NelyoHealth as",["Adult patient · my own care"])],primary:"Continue as patient",links:[link("sign-in","Back to sign in")]},
  "consent-center":{heading:"Preview a consent decision",fields:[select("scope","Consent to review",["Consultation participation","Care team sharing"]),select("decision","Decision",["Grant in demo","Withdraw in demo"])],primary:"Record demo decision",links:[link("availability","Pick a demo time"),link("care-team","View care team")]},
  "verify-email":{heading:"Verify your email address",fields:[fixtureCode()],primary:"Verify demo email",links:[link("create-account","Change demo email")]},
  "account":{heading:"Account actions",fields:[select("task","What would you like to do?",["Edit profile","Manage security","Review consent","Sign out of demo"])],primary:"Continue",links:[link("dashboard","Back to dashboard")]},
  "onboarding":{heading:"Before your first consultation",fields:[check("understand","I understand that this demo does not provide medical care",true)],primary:"Start profile setup",links:[link("identity","Review identity requirements")]},
  "profile":{heading:"Patient details",fields:[field("name","Full name","text",true,"Invent a name."),select("location","Example care location",["Demo clinic · Lagos","Demo clinic · Abuja"]),field("contact","Emergency contact label","text",false,"Use a nickname only. Do not enter a phone number.")],primary:"Save demo profile",links:[link("onboarding","Back to onboarding")]},
  "history":{heading:"Prepare your medical history",fields:[select("allergies","Allergy status",["Not sure","None in this example","Review with the clinician"]),select("medications","Medication status",["None in this example","I’ll discuss at the visit"]),field("history","Fictional note for this example","multiline",false,"Do not enter details about a real person.")],primary:"Save demo history",links:[link("profile","Back to profile")]},
  "identity":{heading:"Submit a fictional ID reference",fields:[field("reference","Synthetic reference","text",true,"Format: SYN-ID- followed by eight letters or digits, e.g. SYN-ID-DEMO0001.")],primary:"Submit fictional reference",links:[link("dashboard","Back to dashboard")],help:"No file upload or government ID. Reviewer outcomes are separately labeled simulations."},
  "dashboard":{heading:"What would you like to do?",fields:[select("task","Next action",["Book a visit","Check identity status","Read notifications","View records"])],primary:"Open selected area",links:[link("support","Get help")]},
  "symptoms":{heading:"Describe the reason for this example visit",fields:[select("reason","Main reason",["Routine follow-up","General appointment","Discuss a medication"]),select("duration","How long in this example?",["New today","Several days","Ongoing"]),select("urgency","Synthetic routing scenario",["Routine example","Immediate safety example"]),field("notes","Fictional details","multiline",false,"No real medical information. This is not triage.")],primary:"Review demo intake",links:[link("dashboard","Cancel and return")]},
  "intake-review":{heading:"Confirm the intake summary",fields:[check("reviewed","I have reviewed this example summary",true)],primary:"Continue to visit type",links:[link("symptoms","Edit intake")],help:"This screen does not run AI or assess clinical urgency."},
  "consultation-type":{heading:"How would you prefer to meet?",fields:[select("mode","Visit format",["Video preview","Audio preview"])],primary:"Find demo times",links:[link("intake-review","Back to the summary")]},
  "availability":{heading:"Select a clinician and time",fields:[select("clinician","Clinician",["Any available demo clinician","Demo clinician A"]),select("slot","Available time · WAT",["Tuesday · 10:30 WAT","Wednesday · 14:00 WAT"])],primary:"Use this time",links:[link("consultation-type","Change visit type")]},
  "booking":{heading:"Confirm your appointment details",fields:[field("reason","Fictional reason for visit","text",true,"Example: routine follow-up."),check("confirmed","I’ve reviewed the selected time and understand this only books a demo",true)],primary:"Confirm demo appointment",links:[link("availability","Change time"),link("identity","Review identity status"),link("verify-email","Verify demo email"),link("consent-center","Review clinical consent"),link("checkout","Check payment or benefits"),link("visit-recovery","Reschedule or cancel demo")]},
  "checkout":{heading:"Check the example payment route",fields:[select("payment","Payment or benefit route",["Self-pay preview","HMO benefit preview","Sponsor-funded preview"])],primary:"Check demo eligibility",links:[link("booking","Return to booking")],help:"No payment credentials, live prices or charges."},
  "waiting-room":{heading:"Prepare to join",fields:[check("ready","I’m ready to open the simulated consultation",true)],primary:"Join demo visit",links:[link("booking","Back to appointment details"),link("visit-recovery","Visit recovery")],help:"Camera and microphone stay off."},
  "live-visit":{heading:"Consultation controls",fields:[],primary:"Join simulated visit",links:[link("waiting-room","Back to waiting room"),link("summary","See summary screen"),link("visit-recovery","Connection and audio recovery")],help:"Media status and clinician completion are separate."},
  "summary":{heading:"Review visit follow-up",fields:[check("reviewed","I have read the sample follow-up",true)],primary:"Acknowledge sample summary",links:[link("records","See medical records"),link("prescriptions","View prescriptions")]},
  "prescriptions":{heading:"Find a prescription",fields:[select("filter","Prescription status",["All","Active","Completed"])],primary:"Apply prescription filter",links:[link("provider-options","View provider options"),link("fulfillment","Check fulfillment")]},
  "lab-requests":{heading:"Find a lab request",fields:[select("filter","Request status",["All","Awaiting appointment","Completed"])],primary:"Apply request filter",links:[link("book-lab","Book demo lab visit"),link("result-detail","Reviewed and corrected results")]},
  "book-lab":{heading:"Schedule example collection",fields:[select("method","Collection option",["Collection center","Home collection"]),select("slot","Example collection slot",["Thursday · 09:00 WAT","Friday · 11:30 WAT"])],primary:"Confirm demo lab request",links:[link("lab-requests","Back to lab requests")]},
  "fulfillment":{heading:"Check an order",fields:[select("method","Fulfillment preference",["Pickup","Delivery"])],primary:"Check demo fulfillment",links:[link("provider-options","View provider options"),link("prescriptions","Back to prescriptions"),link("authorized-fulfillment","Check exact-order access")]},
  "records":{heading:"Browse your records",fields:[select("record","Record type",["All","Consultations","Prescriptions","Lab results"])],primary:"Filter records",links:[link("summary","View visit summary")]},
  "care-team":{heading:"Review care team access",fields:[select("member","Team member",["Demo clinician","Delegated access"])],primary:"View selected access",links:[link("consent-center","Manage consent preview"),link("care-invitation","Care or funding invitation")]},
  "notifications":{heading:"Manage updates",fields:[select("filter","Show notifications",["All updates","Unread only","Read only"])],primary:"Apply notification filter",links:[link("settings","Notification preferences")]},
  "support":{heading:"Compose a demo request",fields:[select("category","What do you need help with?",["Account access","Appointment issue","Clinical complaint"]),field("subject","Subject","text",true,"Use an invented subject."),field("details","Fictional message","multiline",true,"Do not enter names, phone numbers, or health details about a real person.")],primary:"Preview support request",links:[link("dashboard","Back to dashboard"),link("complaint-status","Track a demo case")],help:"No ticket is sent. Do not use this screen to request urgent help."},
  "settings":{heading:"Patient preferences",fields:[select("language","Preferred language",["English","Yorùbá (preference only)","Igbo (preference only)","Hausa (preference only)"]),check("reminders","Show reminders in this preview")],primary:"Save demo preferences",links:[link("mfa-setup","Security and MFA"),link("consent-center","Consent center")]},
  "provider-options":{heading:"Review available provider names",fields:[select("provider","Example provider",["Example Partner"])],primary:"Select demo provider",links:[link("fulfillment","Check fulfillment")],help:"Address and contact details are not shown before verified order access."},
"emergency":{"heading":"Get help without signing in","fields":[{"name":"situation","label":"Example scenario","kind":"select","options":["Location available","Location unavailable","Receiving service unreachable"],"required":true}],"primary":"Review a safety scenario","links":[{"key":"support","label":"Non-emergency support"},{"key":"minor-emergency","label":"Pediatric warning"}],"help":"If someone is in immediate danger, contact local emergency services now. The demo does not dial or dispatch."},
"specialist-directory":{"heading":"Find a demo specialist","fields":[{"name":"specialty","label":"Specialty","kind":"select","options":["General specialist","Eye care","Other · no example availability"],"required":true}],"primary":"Apply specialty filter","links":[{"key":"specialist-profile","label":"Open sample specialist profile"},{"key":"summary","label":"Back to visit summary"}]},
"specialist-profile":{"heading":"Specialist options","fields":[{"name":"scope","label":"Consultation scope","kind":"select","options":["Routine referral preview","No available match"],"required":true}],"primary":"Use this demo profile","links":[{"key":"specialist-directory","label":"Back to directory"}]},
"specialist-booking":{"heading":"Confirm a demo specialist visit","fields":[{"name":"slot","label":"Example referral appointment","kind":"select","options":["Monday · 11:00 WAT","Friday · 15:30 WAT"],"required":true},{"name":"consent","label":"I confirm the fictional referral and consent details","kind":"check","required":true}],"primary":"Confirm specialist demo","links":[{"key":"specialist-profile","label":"Back to specialist"},{"key":"emergency","label":"Emergency guidance"}]},
"authorized-fulfillment":{"heading":"Check order-bound access","fields":[{"name":"order","label":"Order reference","kind":"select","options":["DEMO-ORDER-001","DEMO-OTHER-ORDER"],"required":true},{"name":"actor","label":"Access context","kind":"select","options":["Patient and organization match","Wrong patient","Wrong organization"],"required":true},{"name":"payment","label":"Payment fixture","kind":"select","options":["Pending","Paid exact order","Reversed"],"required":true}],"primary":"Check synthetic access","links":[{"key":"fulfillment","label":"Back to fulfillment"},{"key":"payment-recovery","label":"Payment or refund status"}],"help":"All collection information is fictional; no real provider address, map or phone is used."},
"visit-recovery":{"heading":"Handle a visit disruption","fields":[{"name":"event","label":"Scenario","kind":"select","options":["Slot taken","Reschedule","Cancel appointment","Patient no-show","Clinician no-show","Camera permission denied","Connection lost","Reconnect","Clinician-approved audio fallback","Audio unavailable"],"required":true}],"primary":"Apply recovery scenario","links":[{"key":"availability","label":"Choose a different time"},{"key":"live-visit","label":"Back to consultation"},{"key":"emergency","label":"Emergency guidance"}]},
"payment-recovery":{"heading":"Review payment exceptions","fields":[{"name":"event","label":"Expected provider outcome","kind":"select","options":["Pending","Payment failed","Payment expired","Paid exact order","Wrong order","Canceled","Refund requested","Refund failed","Refunded","Reversed"],"required":true}],"primary":"Apply payment fixture","links":[{"key":"checkout","label":"Back to demo checkout"},{"key":"authorized-fulfillment","label":"Check authorized fulfillment"}]},
"account-recovery":{"heading":"Choose a recovery path","fields":[{"name":"event","label":"Scenario","kind":"select","options":["Reset or activation link expired","Lost device","Backup factor available","Identity mismatch","Duplicate identity","No backup factor","Suspicious activity"],"required":true}],"primary":"Review recovery path","links":[{"key":"forgot-password","label":"Request a new demo link"},{"key":"support","label":"Request support"},{"key":"identity","label":"Review identity status"}]},
"result-detail":{"heading":"Preview result release","fields":[{"name":"event","label":"Result state","kind":"select","options":["Awaiting release","Delayed result","Reviewed by clinician","Corrected · same result history","Critical · contact workflow only"],"required":true}],"primary":"Apply result fixture","links":[{"key":"lab-requests","label":"Back to lab requests"},{"key":"emergency","label":"Emergency guidance"}]},
"complaint-status":{"heading":"Preview a complaint case","fields":[{"name":"event","label":"Case state","kind":"select","options":["Received","Assigned","Under review","Resolved","Appeal requested","Wrong account"],"required":true}],"primary":"Apply case status","links":[{"key":"support","label":"Back to support"}]},
"care-invitation":{"heading":"Review a fictional invitation","fields":[{"name":"kind","label":"Invitation type","kind":"select","options":["Adult family invitation","Diaspora funding invitation"],"required":true},{"name":"event","label":"Response","kind":"select","options":["Accept funding only","Decline","Expired or wrong person","Revoke sharing"],"required":true}],"primary":"Record demo response","links":[{"key":"care-team","label":"Back to care team"},{"key":"consent-center","label":"Review sharing consent"}]},
"guardian-dashboard":{"heading":"Guardian access and dependents","fields":[{"name":"authority","label":"Authority state","kind":"select","options":["Pending verification","Verified guardian · fixture","Funding only","Disputed or revoked"],"required":true}],"primary":"Apply guardian fixture","links":[{"key":"add-dependent","label":"Add fictional dependent"},{"key":"minor-consent","label":"Consent"},{"key":"minor-care-summary","label":"Care summary"},{"key":"minor-access-audit","label":"Access audit"},{"key":"minor-safeguarding","label":"Safeguarding"}],"help":"Deferred minor-care simulation. No real child data, care access or contact is enabled."},
"add-dependent":{"heading":"Create a fictional dependent","fields":[{"name":"age","label":"Example age group","kind":"select","options":["Infant","Child","Pre-teen","Adolescent"],"required":true},{"name":"match","label":"Identity check fixture","kind":"select","options":["No existing match","Possible duplicate"],"required":true}],"primary":"Save dependent fixture","links":[{"key":"minor-profile","label":"Continue to minor profile"},{"key":"guardian-dashboard","label":"Guardian dashboard"}],"help":"Deferred minor-care simulation. No real child data, care access or contact is enabled."},
"minor-profile":{"heading":"Review fixture profile","fields":[{"name":"school","label":"School information","kind":"select","options":["Not provided","Fictional school record"],"required":true},{"name":"emergency","label":"Emergency contact status","kind":"select","options":["Not provided","Verified fixture contact"],"required":true},{"name":"allergies","label":"Example allergy record","kind":"select","options":["Not reviewed","Review with clinician"],"required":true}],"primary":"Save example profile","links":[{"key":"minor-consent","label":"Continue to consent"},{"key":"guardian-dashboard","label":"Guardian dashboard"}],"help":"Deferred minor-care simulation. No real child data, care access or contact is enabled."},
"minor-consent":{"heading":"Review authority and consent","fields":[{"name":"consent","label":"Consent action","kind":"select","options":["Grant consultation consent","Withdraw consultation consent","Dispute authority"],"required":true},{"name":"understood","label":"I reviewed the fictional consent and its scope","kind":"check","required":true}],"primary":"Record demo decision","links":[{"key":"adolescent-welcome","label":"Adolescent introduction"},{"key":"pediatric-intake","label":"Pediatric intake"},{"key":"guardian-dashboard","label":"Guardian dashboard"}],"help":"Deferred minor-care simulation. No real child data, care access or contact is enabled."},
"adolescent-welcome":{"heading":"Prepare for the assent step","fields":[{"name":"understood","label":"I understand this is a fictional walkthrough, not real care","kind":"check","required":true}],"primary":"Continue to assent","links":[{"key":"adolescent-assent","label":"Adolescent assent"},{"key":"adolescent-privacy","label":"Privacy boundaries"}],"help":"Deferred minor-care simulation. No real child data, care access or contact is enabled."},
"adolescent-assent":{"heading":"Choose a response","fields":[{"name":"assent","label":"Response","kind":"select","options":["Assent given","Not ready","Ask a question first"],"required":true}],"primary":"Record fictional assent","links":[{"key":"adolescent-privacy","label":"Review privacy"},{"key":"guardian-dashboard","label":"Guardian dashboard"}],"help":"Deferred minor-care simulation. No real child data, care access or contact is enabled."},
"adolescent-privacy":{"heading":"Review visibility","fields":[{"name":"visibility","label":"Visibility preference","kind":"select","options":["Minimum necessary only","Do not share optional updates"],"required":true},{"name":"understood","label":"I understand safety exceptions require an approved human process","kind":"check","required":true}],"primary":"Save demo visibility","links":[{"key":"minor-access-audit","label":"Review access audit"},{"key":"guardian-dashboard","label":"Guardian dashboard"}],"help":"Deferred minor-care simulation. No real child data, care access or contact is enabled."},
"pediatric-intake":{"heading":"Review pediatric intake scenario","fields":[{"name":"scenario","label":"Example intake route","kind":"select","options":["Routine example","Safety warning example","Connection interrupted"],"required":true}],"primary":"Preview intake result","links":[{"key":"minor-emergency","label":"Open safety warning"},{"key":"pediatric-booking","label":"Review pediatric booking"}],"help":"Deferred minor-care simulation. No real child data, care access or contact is enabled."},
"minor-emergency":{"heading":"Review a safety fallback","fields":[{"name":"situation","label":"Example scenario","kind":"select","options":["Location available","Location unavailable","Receiving service unreachable"],"required":true}],"primary":"Apply warning scenario","links":[{"key":"emergency","label":"Emergency guidance"},{"key":"guardian-dashboard","label":"Guardian dashboard"}],"help":"Deferred minor-care simulation. No real child data, care access or contact is enabled."},
"pediatric-booking":{"heading":"Review pediatric booking","fields":[{"name":"slot","label":"Example pediatric appointment","kind":"select","options":["Thursday · 10:00 WAT","Friday · 14:30 WAT"],"required":true},{"name":"present","label":"I confirm the fictional guardian will be present","kind":"check","required":true}],"primary":"Confirm pediatric demo","links":[{"key":"pediatric-waiting","label":"Pediatric waiting room"},{"key":"minor-consent","label":"Review guardian consent"},{"key":"adolescent-assent","label":"Review adolescent assent"}],"help":"Deferred minor-care simulation. No real child data, care access or contact is enabled."},
"pediatric-waiting":{"heading":"Confirm guardian presence","fields":[{"name":"present","label":"The verified fictional guardian is present","kind":"check","required":true}],"primary":"Enter simulated pediatric visit","links":[{"key":"pediatric-live","label":"Open consultation controls"},{"key":"minor-emergency","label":"Safety warning"}],"help":"Deferred minor-care simulation. No real child data, care access or contact is enabled."},
"pediatric-live":{"heading":"Pediatric call controls","fields":[{"name":"event","label":"Call scenario","kind":"select","options":["Connect demo","Guardian disconnected","Reconnect guardian","End demo call"],"required":true}],"primary":"Apply call scenario","links":[{"key":"pediatric-summary","label":"Pediatric summary"},{"key":"minor-emergency","label":"Safety warning"}],"help":"Deferred minor-care simulation. No real child data, care access or contact is enabled."},
"pediatric-summary":{"heading":"Review released sample","fields":[{"name":"reviewed","label":"I have read the released fictional follow-up","kind":"check","required":true}],"primary":"Acknowledge pediatric summary","links":[{"key":"minor-care-summary","label":"Guardian care summary"},{"key":"guardian-dashboard","label":"Guardian dashboard"}],"help":"Deferred minor-care simulation. No real child data, care access or contact is enabled."},
"minor-prescriptions":{"heading":"Preview a prescription status","fields":[{"name":"event","label":"Status","kind":"select","options":["No signed prescription","Clinician-reviewed example","Withdrawn example"],"required":true}],"primary":"Apply prescription filter","links":[{"key":"pediatric-summary","label":"Back to pediatric summary"},{"key":"guardian-dashboard","label":"Guardian dashboard"}],"help":"Deferred minor-care simulation. No real child data, care access or contact is enabled."},
"minor-labs":{"heading":"Review lab requests","fields":[{"name":"event","label":"Lab status","kind":"select","options":["No active request","Awaiting scheduling","Reviewed example result","Corrected example result"],"required":true}],"primary":"Apply lab filter","links":[{"key":"pediatric-summary","label":"Back to pediatric summary"},{"key":"guardian-dashboard","label":"Guardian dashboard"}],"help":"Deferred minor-care simulation. No real child data, care access or contact is enabled."},
"minor-immunizations":{"heading":"Review fictional history","fields":[{"name":"event","label":"View","kind":"select","options":["Verified sample entries","No records available","Pending review"],"required":true}],"primary":"Apply history filter","links":[{"key":"minor-care-summary","label":"Back to care summary"},{"key":"guardian-dashboard","label":"Guardian dashboard"}],"help":"Deferred minor-care simulation. No real child data, care access or contact is enabled."},
"minor-growth":{"heading":"Choose a growth or vitals view","fields":[{"name":"event","label":"Measure","kind":"select","options":["Height timeline","Weight timeline","Temperature observations","No data"],"required":true}],"primary":"Change chart fixture","links":[{"key":"minor-care-summary","label":"Back to care summary"},{"key":"guardian-dashboard","label":"Guardian dashboard"}],"help":"Deferred minor-care simulation. No real child data, care access or contact is enabled."},
"minor-school":{"heading":"Review sharing boundaries","fields":[{"name":"event","label":"Record","kind":"select","options":["No school note","Clinician-approved sample note","Sharing restricted"],"required":true}],"primary":"Preview selected record","links":[{"key":"adolescent-privacy","label":"Review privacy"},{"key":"guardian-dashboard","label":"Guardian dashboard"}],"help":"Deferred minor-care simulation. No real child data, care access or contact is enabled."},
"minor-care-partners":{"heading":"Review a delegated role","fields":[{"name":"event","label":"Access step","kind":"select","options":["Review current scope","Request limited task access","Revoke existing scope"],"required":true}],"primary":"Apply access fixture","links":[{"key":"minor-access-audit","label":"View access audit"},{"key":"guardian-dashboard","label":"Guardian dashboard"}],"help":"Deferred minor-care simulation. No real child data, care access or contact is enabled."},
"minor-safeguarding":{"heading":"Review a safeguarding route","fields":[{"name":"event","label":"Routing choice","kind":"select","options":["Immediate safety concern","Non-immediate concern","I cannot safely provide details"],"required":true}],"primary":"Preview reporting route","links":[{"key":"minor-emergency","label":"Pediatric emergency warning"},{"key":"guardian-dashboard","label":"Guardian dashboard"}],"help":"Deferred minor-care simulation. No real child data, care access or contact is enabled."},
"minor-care-summary":{"heading":"Review permitted summary","fields":[{"name":"event","label":"View","kind":"select","options":["Latest released summary","Next steps only","No releases"],"required":true}],"primary":"Filter guardian summary","links":[{"key":"pediatric-summary","label":"Open consultation summary"},{"key":"minor-prescriptions","label":"Child prescriptions"},{"key":"minor-labs","label":"Child labs"},{"key":"minor-immunizations","label":"Immunization history"},{"key":"minor-growth","label":"Growth and vitals"},{"key":"minor-school","label":"School health records"},{"key":"minor-care-partners","label":"Care partner access"}],"help":"Deferred minor-care simulation. No real child data, care access or contact is enabled."},
"minor-access-audit":{"heading":"Filter fictional access events","fields":[{"name":"event","label":"Audit type","kind":"select","options":["All demo events","Consent changes","Restricted access","No events"],"required":true}],"primary":"Apply audit filter","links":[{"key":"adolescent-privacy","label":"Review sharing boundaries"},{"key":"guardian-dashboard","label":"Guardian dashboard"}],"help":"Deferred minor-care simulation. No real child data, care access or contact is enabled."}
};

export type Values=Record<string,string|boolean>;
export type UIState=PreviewState & {
  email:string; verified:boolean; signedIn:boolean; intake:string; format:string; profile:string;
  consent:string; mfa:boolean; payment:string; lab:string; support:boolean; settings:string;
  summary:boolean; camera:boolean; microphone:boolean;
  careConsent:boolean; paidSlot:string|null; payStatus:string; released:boolean; visitIssue:string;
  specialistChosen:boolean; specialistBooking:string;
  guardian:"pending"|"verified"|"funding"|"disputed"; dependent:string; duplicate:boolean;
  minorConsent:boolean; assent:"unknown"|"given"|"withheld"; minorBooked:boolean;
  minorSignal:"idle"|"waiting"|"connected"|"interrupted"|"ended"; minorReleased:boolean;
  filters:Record<string,string>; lastResult:Record<string,string>;
};
export const uiInitial:UIState={...initial,email:"",verified:false,signedIn:false,intake:"",format:"",
  profile:"",consent:"",mfa:false,payment:"",lab:"",support:false,settings:"",summary:false,camera:false,microphone:false,
  careConsent:false,paidSlot:null,payStatus:"No payment attempted",released:false,visitIssue:"",
  specialistChosen:false,specialistBooking:"",
  guardian:"pending",dependent:"",duplicate:false,minorConsent:false,assent:"unknown",minorBooked:false,
  minorSignal:"idle",minorReleased:false,filters:{},lastResult:{}};
export type UIResult={state:UIState;message:string;errors?:Record<string,string>;go?:string};

export function draftsFor(key:string,state:UIState):Values {
  if (["sign-in","forgot-password","create-account"].includes(key) && state.email)
    return key==="create-account" && state.profile?{email:state.email,name:state.profile}:{email:state.email};
  if(key==="profile" && state.profile) return {name:state.profile};
  if(key==="availability" && state.slot) return {slot:state.slot};
  if(state.filters[key]) return {[key==="records"?"record":key==="care-team"?"member":"filter"]:state.filters[key]};
  return {};
}

const accessibleMinorViews=new Set(["guardian-dashboard","minor-emergency","minor-safeguarding"]);
export function accessFor(key:string,state:UIState):string|null {
  if(findScreen(key)?.id.startsWith("MED-MIN-") && !accessibleMinorViews.has(key)){
    if(state.guardian!=="verified") return "Restricted. Verified fictional guardian authority is required. Emergency guidance remains available.";
    if(key!=="add-dependent" && (!state.dependent || state.duplicate))
      return state.duplicate?"Possible match held for manual review. No existing record is shown.":"Add a fictional dependent first.";
    if(key==="pediatric-summary" && !state.minorReleased)return "Waiting for separate simulated clinician release.";
  }
  if(key==="summary"&&!state.released)return "No signed follow-up is available. A separate clinician release is required.";
  return null;
}
export function submitForm(key:string,values:Values,state:UIState):UIResult {
  const blocked=accessFor(key,state);
  if(blocked)return {state,message:blocked};
  const definition=forms[key];
  if(!definition)return {state,message:"This screen is unavailable."};
  const s=(name:string)=>String(values[name]??"").trim();
  const errors:Record<string,string>={};
  for(const f of definition.fields) {
    const value=s(f.name);
    if(f.kind==="check") { if(f.required&&values[f.name]!==true)errors[f.name]="Check this box to continue.";continue;}
    if(!value){if(f.required)errors[f.name]="Enter or select a value.";continue;}
    if(value.length>(f.kind==="multiline"?500:100))errors[f.name]="This entry is too long for the demo.";
    if(f.kind==="select"&&!f.options?.includes(value))errors[f.name]="Choose one of the listed options.";
    if(f.kind==="email"&&!/^[A-Z0-9._%+-]+@example\.(invalid|test)$/i.test(value))errors[f.name]="Use a fictional @example.invalid or @example.test address.";
    if(f.kind==="password"&&value.length<8)errors[f.name]="Use at least eight fictional characters.";
    if(f.kind==="code"&&value!=="123456")errors[f.name]="Use the demo code 123456.";
  }
  if((key==="create-account"||key==="reset-password") && s("confirm")!==s("password")) errors.confirm="The two demo passwords must match.";
  if(key==="identity"&&s("reference")&&!/^SYN-ID-[A-Z0-9]{8}$/.test(s("reference"))) errors.reference="Use a fictional reference such as SYN-ID-DEMO0001.";
  if(Object.keys(errors).length)return {state,message:"Check the highlighted fields and try again.",errors};

  const done=(update:Partial<UIState>,message:string,go?:string):UIResult=>({
    state:{...state,...update,lastResult:{...state.lastResult,[key]:message}},message,...(go?{go}:{})
  });
  switch(key){
    case "sign-in":return done({signedIn:true,email:s("email")},"Signed into the local demo only.","dashboard");
    case "create-account":return done({...uiInitial,email:s("email"),profile:s("name")},"Demo account created. No email was sent.","verify-email");
    case "forgot-password":return done({email:s("email")},"Reset requested in the demo only.","reset-password");
    case "reset-password":return done({signedIn:false},"Demo reset completed. No password was saved.","sign-in");
    case "verify-email":return done({verified:true},"Email verified in the demo. Identity review is still separate.","onboarding");
    case "mfa-setup":return done({mfa:true},"Second factor enabled in the demo only.","mfa-challenge");
    case "mfa-challenge":return done({},"Demo second factor accepted.","account");
    case "role-selection":return done({},"Adult patient selected.","onboarding");
    case "consent-center":return done({
      consent:s("scope")+" · "+s("decision"),
      ...(s("scope")==="Consultation participation"?s("decision")==="Grant in demo"
        ?{careConsent:true}:{careConsent:false,signal:"idle",camera:false,microphone:false}:{} )
    },"Demo consent preference recorded. No real access changed.");
    case "emergency": case "minor-emergency":
      return done({},s("situation")==="Location unavailable"
        ? "Location is not required to seek emergency help. The demo does not request your location or contact anyone."
        : s("situation")==="Receiving service unreachable"
          ? "Do not wait for this demo. Seek local emergency help through an available route."
          : "This demo cannot dispatch help. For immediate danger, contact local emergency services now.");
    case "specialist-directory": return done({filters:{...state.filters,[key]:s("specialty")}},
      s("specialty").startsWith("Other")?"No sample match for this specialty. Return to the referral and review alternatives.":"One fictional specialist is available in this preview.");
    case "specialist-profile":
      if(s("scope")==="No available match")return done({specialistChosen:false},"No demo appointment available. Return to the directory.","specialist-directory");
      return done({specialistChosen:true},"Fictional specialist selected.","specialist-booking");
    case "specialist-booking":
      if(!state.specialistChosen)return done({},"Select a fictional specialist profile first.");
      if(state.specialistBooking)return done({},"One specialist visit is already booked in this demo.");
      return done({specialistBooking:s("slot")},"Fictional specialist time confirmed. No referral or appointment was sent.");
    case "authorized-fulfillment":{
      const allowed=s("order")==="DEMO-ORDER-001" && s("actor")==="Patient and organization match" && s("payment")==="Paid exact order";
      return done({filters:{...state.filters,[key]:allowed?"allow-fixture":"deny"}},
        allowed?"Exact paid fixture and matching scope verified in simulation.":"Access denied. No collection information is shown.");
    }
    case "payment-recovery":{
      const event=s("event");
      const recorded=event==="Paid exact order"&&Boolean(state.slot)&&Boolean(state.payment);
      return done({payStatus:recorded?"Paid for selected fixture":event==="Paid exact order"?"No selected order or funding route":event,
        paidSlot:recorded?state.slot:null,filters:{...state.filters,"authorized-fulfillment":"deny"}},
        recorded?"Synthetic payment succeeded for the exact selected slot.":"No payment or refund was sent. This fixture does not unlock provider details.",
        recorded?"booking":undefined);
    }
    case "visit-recovery":{
      const event=s("event");
      if(["Slot taken","Reschedule","Cancel appointment","Patient no-show","Clinician no-show"].includes(event)){
        if(state.released)return done({},"A signed visit cannot be changed through this demo recovery control.");
        return done({visitIssue:event,appointment:"none",slot:null,paidSlot:null,signal:"idle",camera:false,microphone:false},
          "Demo visit: "+event+". Select a new slot when appropriate. No actual appointment or payment changed.");
      }
      if(state.appointment!=="booked"||state.released)return done({},"There is no active demo visit to recover.");
      if(event==="Reconnect")return state.signal==="interrupted"
        ?done({signal:"waiting",visitIssue:event},"Reconnection requested. Join again when the demo connects.","live-visit")
        :done({},"No interruption is pending.");
      if(event==="Clinician-approved audio fallback")return state.signal==="interrupted"
        ?done({signal:"audio-only",camera:false,visitIssue:event},"Audio-only approved in the fixture; the visit is not signed.","live-visit")
        :done({},"Audio fallback is available in the simulation only after an interruption.");
      return done({signal:"interrupted",camera:false,microphone:false,visitIssue:event},
        "Media interrupted. Nothing was signed. Choose reconnect, approved audio fallback, or follow the safety path.");
    }
    case "account-recovery":return done({filters:{...state.filters,[key]:s("event")}},
      ["Identity mismatch","Duplicate identity","Suspicious activity"].includes(s("event"))
        ?"Recovery paused for manual review. No other account or record is disclosed."
        :s("event")==="No backup factor"?"Use support-assisted recovery; do not create a duplicate account.":"Demo recovery option recorded. No real session or device changed.");
    case "result-detail": return done({filters:{...state.filters,[key]:s("event")}},
      s("event").startsWith("Critical")?"Critical-result contact workflow only. No clinical result is shown.":"Lab result fixture updated.");
    case "complaint-status":return done({filters:{...state.filters,[key]:s("event")}},
      s("event")==="Wrong account"?"No case details disclosed.":"Fictional case status updated. No ticket was created.");
    case "care-invitation": return done({filters:{...state.filters,[key]:s("event")}},"Demo invitation response recorded. Funding and clinical access remain separate.");
    case "guardian-dashboard":{
      const chosen=s("authority");
      const guardian=chosen==="Verified guardian · fixture"?"verified":chosen==="Funding only"?"funding":chosen==="Disputed or revoked"?"disputed":"pending";
      if(guardian!==state.guardian)return done({guardian,dependent:"",duplicate:false,minorConsent:false,assent:"unknown",minorBooked:false,minorSignal:"idle",minorReleased:false,filters:{}},
        "Guardian context changed. Previous dependent and access state were cleared.");
      return done({},"Guardian fixture selected.");
    }
    case "add-dependent":
      if(s("match")==="Possible duplicate")return done({dependent:"",duplicate:true,minorConsent:false,assent:"unknown",minorBooked:false,minorSignal:"idle",minorReleased:false},
        "Possible match flagged. No automatic link, merge or record disclosure.");
      if(state.dependent || state.duplicate)return done({},"This fixture already has a dependent or unresolved match. Use the manual-review simulation first.");
      return done({dependent:s("age")},"Fictional dependent created for this demo.","minor-profile");
    case "minor-profile":return done({filters:{...state.filters,[key]:s("school")+" · "+s("emergency")+" · "+s("allergies")}},"Fictional profile reviewed.","minor-consent");
    case "minor-consent":
      if(s("consent")==="Dispute authority")return done({guardian:"disputed",dependent:"",minorConsent:false,assent:"unknown",minorBooked:false,minorSignal:"idle",minorReleased:false,filters:{}},"Authority disputed. Dependent access is now restricted.","guardian-dashboard");
      if(s("consent")==="Withdraw consultation consent")return done({minorConsent:false,assent:"unknown",minorBooked:false,minorSignal:"idle",minorReleased:false},"Demo consent withdrawn. Booking and consultation access are locked.");
      return done({minorConsent:true},"Fictional guardian consent recorded.");
    case "adolescent-welcome":return done({},"Adolescent preparation complete in the walkthrough.","adolescent-assent");
    case "adolescent-assent":
      if(state.dependent!=="Adolescent")return done({},"The assent example applies only to the fictional adolescent fixture.");
      return s("assent")==="Assent given"
        ?done({assent:"given"},"Fictional assent recorded separately from guardian consent.")
        :done({assent:"withheld",minorBooked:false,minorSignal:"idle",minorReleased:false},"Assent not given. No demo adolescent appointment may continue.");
    case "adolescent-privacy":return done({filters:{...state.filters,[key]:s("visibility")}},"Preference stored in memory only. No private adolescent entries are exposed.");
    case "pediatric-intake":
      if(s("scenario")==="Safety warning example")return done({},"Safety warning open without consent or payment gating.","minor-emergency");
      if(s("scenario")==="Connection interrupted")return done({},"Demo intake was interrupted. Restart safely; no clinical information persisted.");
      return done({},"Routine fictional intake reviewed.");
    case "pediatric-booking":
      if(!state.minorConsent)return done({},"Record fictional guardian consent before booking.");
      if(state.dependent==="Adolescent"&&state.assent!=="given")return done({},"Record adolescent assent separately before booking.");
      if(state.minorBooked)return done({},"The fictional pediatric appointment is already booked.");
      return done({minorBooked:true,minorReleased:false,minorSignal:"idle",filters:{...state.filters,[key]:s("slot")}},"Pediatric demo booking confirmed; no visit scheduled.");
    case "pediatric-waiting":
      if(!state.minorBooked || !state.minorConsent || (state.dependent==="Adolescent"&&state.assent!=="given"))
        return done({},"An eligible fictional appointment and a present guardian are required.");
      return done({minorSignal:"waiting"},"Guardian presence confirmed in the waiting room.","pediatric-live");
    case "pediatric-live":{
      if(!state.minorBooked || !state.minorConsent || state.minorReleased || (state.dependent==="Adolescent"&&state.assent!=="given"))
        return done({},"There is no eligible, unreleased fictional pediatric visit.");
      const action=s("event");
      if(action==="Guardian disconnected"&&state.minorSignal==="connected")
        return done({minorSignal:"interrupted"},"Paused because the guardian is no longer present.");
      if(action==="Reconnect guardian"&&state.minorSignal==="interrupted")
        return done({minorSignal:"waiting"},"Guardian rejoined the fixture. Reconnect explicitly.");
      if(action==="End demo call"&&state.minorSignal==="connected")
        return done({minorSignal:"ended"},"Call ended. No clinician summary was released.");
      if(action==="Connect demo"&&state.minorSignal==="waiting")
        return done({minorSignal:"connected"},"Pediatric connection simulated with guardian present.");
      return done({},"This transition is unavailable in the current pediatric visit state.");
    }
    case "pediatric-summary":return done({},"Released pediatric sample acknowledged.");
    case "minor-safeguarding":
      return s("event")==="Immediate safety concern"?done({},"Emergency guidance opened; no report was sent.","minor-emergency")
        :done({},"Human-review route modeled; the demo does not send a safeguarding alert or collect details.");
    case "minor-prescriptions": case "minor-labs": case "minor-immunizations": case "minor-growth":
    case "minor-school": case "minor-care-partners": case "minor-care-summary": case "minor-access-audit":
      return done({filters:{...state.filters,[key]:s("event")}},"Fictional view updated. No real child records were accessed.");
    case "account":
      if(s("task")==="Sign out of demo")return {state:{...uiInitial},message:"Signed out and cleared the demo.",go:"sign-in"};
      return done({},"Opening the selected account area.",s("task")==="Edit profile"?"profile":s("task")==="Manage security"?"mfa-setup":"consent-center");
    case "onboarding":return done({},"Next: review your fictional profile.","profile");
    case "profile":return done({profile:s("name")},"Demo profile saved in memory.","history");
    case "history":return done({},"Demo history step completed. The note was not retained.","identity");
    case "identity":
      if(state.identity==="pending")return done({},"A review is already pending. Use the separately labeled reviewer simulation to continue.");
      if(state.identity==="approved")return done({},"Demo identity is already approved.");
      return done({identity:"pending"},"Fictional reference submitted. Demo booking remains locked until review.");
    case "dashboard":return done({},"Opening your selected area.",s("task")==="Book a visit"?"availability":s("task")==="Check identity status"?"identity":s("task")==="Read notifications"?"notifications":"records");
    case "symptoms":
      if(s("urgency")==="Immediate safety example")return done({},"Safety path opened without booking or payment.","emergency");
      return done({intake:s("reason")+" · "+s("duration")},"Demo intake prepared. The free-text note was not retained.","intake-review");
    case "intake-review":
      if(!state.intake)return done({},"Complete a demo intake before confirming this screen.");
      return done({},"Demo intake confirmed. No assessment was sent.","consultation-type");
    case "consultation-type":return done({format:s("mode")},"Demo visit format selected.","availability");
    case "availability":
      if(state.appointment==="booked")return done({},"A demo appointment already exists. Reset the demo to choose a different time.");
      return done({slot:s("slot"),paidSlot:state.slot===s("slot")?state.paidSlot:null},
        "Demo time selected. Review the payment fixture before booking.","checkout");
    case "booking":
      if(state.identity!=="approved")return done({},"Complete the fictional identity review before booking.");
      if(!state.verified)return done({},"Verify the fictional email before booking.");
      if(!state.careConsent)return done({},"Review and grant consultation consent in the demo first.");
      if(!state.slot)return done({},"Choose a time in Doctor availability first.");
      if(state.paidSlot!==state.slot)return done({},"Apply a successful payment fixture for this exact appointment before booking.");
      if(state.appointment==="booked")return done({},"This demo appointment is already booked.");
      return done({appointment:"booked",released:false,visitIssue:""},"Demo appointment confirmed. No real appointment was made.");
    case "checkout":return done({payment:s("payment")},"Funding route selected. Apply a payment fixture next; no money moves.","payment-recovery");
    case "waiting-room":
      if(state.appointment!=="booked"||!state.careConsent||!state.verified||state.released)return done({},"A booked demo visit, verified email and active consultation consent are required to join.");
      return done({},"Ready to open the simulated consultation.","live-visit");
    case "live-visit":{
      if(state.released||!state.careConsent||!state.verified)
        return done({},"A booked demo visit, verified email and active consultation consent are required. A released visit cannot reopen media.");
      const result=applyAction(findScreen(key)!,state);
      return done({signal:result.state.signal,...(result.state.signal==="ended"?{camera:false,microphone:false}:{})},result.message);
    }
    case "summary":return done({summary:true},"Sample follow-up acknowledged.");
    case "lab-requests":case "prescriptions":case "records":case "notifications":case "care-team":{
      const value=s(key==="records"?"record":key==="care-team"?"member":"filter");
      return done({filters:{...state.filters,[key]:value}},"Showing: "+value+".");
    }
    case "book-lab":return state.lab
      ?done({},"This demo lab request is already saved.")
      :done({lab:s("method")+" · "+s("slot")},"Demo lab request saved. Nothing was scheduled with a lab.");
    case "fulfillment":return done({filters:{...state.filters,[key]:s("method")}},"No authorized order exists in this demo. No address or contact details are shown.");
    case "support":return done({support:true},"Demo request previewed. The subject and message were not retained or sent.");
    case "settings":return done({settings:s("language")+" · Reminders "+(values.reminders===true?"on":"off")},"Preferences saved for this walkthrough only.");
    case "provider-options":return done({},"Example Partner selected. Protected contact details remain hidden.");
    default:return done({},"Preview only.");
  }
}

export function secondaryActions(key:string,state:UIState):readonly {id:string;label:string}[] {
  if(key==="identity"&&state.identity==="pending")return [{id:"approve",label:"Simulate reviewer approval"},{id:"revise",label:"Simulate request for more information"}];
  if(key==="notifications"&&!state.read)return [{id:"read",label:"Mark example notification as read"}];
  if(key==="live-visit"&&state.signal==="connected")return [
    {id:"microphone",label:state.microphone?"Mute demo microphone":"Unmute demo microphone"},
    {id:"camera",label:state.camera?"Stop demo camera":"Start demo camera"}
  ];
  if(key==="live-visit"&&state.signal==="ended"&&state.appointment==="booked"&&state.careConsent&&!state.released)
    return [{id:"release",label:"Simulate clinician signing and release"}];
  if(key==="pediatric-live"&&state.minorSignal==="ended"&&!state.minorReleased&&state.minorConsent&&state.guardian==="verified")
    return [{id:"minor-release",label:"Simulate pediatric clinician release"}];
  if(key==="add-dependent"&&state.duplicate&&state.guardian==="verified")
    return [{id:"resolve-duplicate",label:"Simulate manual review · no match confirmed"}];
  if(key==="verify-email")return [{id:"resend",label:"Simulate resend"}];
  return [];
}
export function runSecondary(key:string,id:string,state:UIState):UIResult {
  if(!secondaryActions(key,state).some(x=>x.id===id))return {state,message:"This action is not available."};
  if(id==="approve")return {state:{...state,identity:"approved"},message:"Reviewer approval simulated. Demo booking is unlocked."};
  if(id==="revise")return {state:{...state,identity:"not-started"},message:"More information requested in the simulation. Submit another fictional reference."};
  if(id==="read")return {state:{...state,read:true},message:"The example notification is now read."};
  if(id==="release")return {state:{...state,released:true},message:"Clinician release simulated separately from ending media.",go:"summary"};
  if(id==="minor-release")return {state:{...state,minorReleased:true},message:"Pediatric clinician release simulated separately.",go:"pediatric-summary"};
  if(id==="resolve-duplicate")return {state:{...state,duplicate:false},message:"Manual review simulated. No account was linked or merged."};
  if(id==="microphone")return {state:{...state,microphone:!state.microphone},message:"Microphone setting simulated. No hardware accessed."};
  if(id==="camera")return {state:{...state,camera:!state.camera},message:"Camera setting simulated. No hardware accessed."};
  return {state,message:"Resend simulated. No email was sent."};
}
export function ctaFor(key:string,state:UIState):string|null {
  if(accessFor(key,state))return null;
  if(key==="live-visit"&&state.released)return null;
  if(key==="live-visit")return actionLabel(findScreen(key)!,state);
  if(key==="identity"&&state.identity!=="not-started")return null;
  if(key==="booking"&&state.appointment==="booked")return null;
  return forms[key]?.primary??null;
}
export function screenRows(key:string,state:UIState):readonly Row[] {
  if(accessFor(key,state))return [];
  switch(key){
    case "emergency":case "minor-emergency":return [row("Sign-in, funding or guardian review","Not required to seek emergency help"),row("Local demo","No facilities, calls, location access or dispatch")];
    case "specialist-directory":return state.filters[key]?.startsWith("Other")?[]:[row("Example profile","Demo specialist A · routine referral")];
    case "specialist-profile":return [row("Example specialist","Demo specialist A"),row("Credentials","Illustrative only; not verified"),row("Bookable scope","Routine referral preview")];
    case "specialist-booking":return [row("Referral context",state.specialistChosen?"Demo specialist selected":"Choose a specialist first"),row("Status",state.specialistBooking||"No slot confirmed")];
    case "authorized-fulfillment":return state.filters[key]==="allow-fixture"
      ?[row("Exact order","DEMO-ORDER-001 · paid fixture"),row("Fictional handover","Training counter A (not a real collection location)")]
      :[row("Order details","Locked until matched, paid-order access is verified")];
    case "visit-recovery":return [row("Most recent visit issue",state.visitIssue||"None in this walkthrough"),row("Visit completion",state.released?"Released by simulated clinician":"Not released")];
    case "payment-recovery":return [row("Order",state.slot||"No time selected"),row("Fixture status",state.payStatus)];
    case "account-recovery":return state.filters[key]?[row("Example recovery request",state.filters[key])]:[];
    case "result-detail": {
      const mode=state.filters[key];
      if(mode==="Reviewed by clinician")return [row("Released fixture","Example result reviewed; no clinical values shown.")];
      if(mode?.startsWith("Corrected"))return [row("Version history","Original retained · corrected fixture reviewed")];
      return [row("Result detail",mode?.startsWith("Critical")?"Held for authorized contact workflow. No clinical result is shown.":mode||"Awaiting release")];
    }
    case "complaint-status":return state.filters[key]&&state.filters[key]!=="Wrong account"?[row("Fictional case",state.filters[key])]:[];
    case "care-invitation":return [row("Funding-only boundary","No access to clinical details"),row("Demo response",state.filters[key]||"Not recorded")];
    case "guardian-dashboard":return [row("Guardian authority",state.guardian),row("Dependent record",state.guardian==="verified"&&state.dependent?"Fictional dependent added":"No record displayed")];
    case "add-dependent":return [row("Identity matching",state.duplicate?"Manual review pending":"No existing record disclosed")];
    case "minor-profile":return [row("Age band",state.dependent),...(state.filters[key]?[row("Fixture fields",state.filters[key])]:[])];
    case "minor-consent":return [row("Guardian consent",state.minorConsent?"Granted in fixture":"Not granted")];
    case "adolescent-assent":return [row("Assent status",state.assent)];
    case "pediatric-booking":return [row("Appointment",state.minorBooked?state.filters[key]:"Not booked"),row("Guardian consent",state.minorConsent?"Recorded":"Required")];
    case "pediatric-waiting":case "pediatric-live":return [row("Guardian and media state",state.minorSignal),row("Real camera and microphone","Not accessed")];
    case "pediatric-summary":return [row("Released fictional follow-up","Minimum-necessary sample; no clinical advice.")];
    case "minor-care-summary":return state.minorReleased&&state.filters[key]!=="No releases"?[row("Released fixture","Fictional follow-up summary")]:[];
    case "minor-access-audit":return state.filters[key]&&state.filters[key]!=="No events"?[row("Fixture audit","Access events only. No record content."),row("Filter",state.filters[key])]:[];
    case "dashboard":return [row("Identity",statusFor(findScreen("identity")!,state)!),row("Next appointment",state.appointment==="booked"?state.slot??"Demo booking":"No appointment booked in this demo")];
    case "identity":return [row("Review status",statusFor(findScreen(key)!,state)!),row("Booking access",state.identity==="approved"?"Demo booking available":"Restricted pending review")];
    case "verify-email":return [row("Email status",state.verified?"Verified in demo":"Awaiting verification"),row("Delivery","Local example only")];
    case "intake-review":return [row("Recorded example",state.intake||"No intake submitted"),row("AI and diagnosis","Not run")];
    case "booking":return [row("Visit format",state.format||"Routine consultation"),row("Selected time",state.slot||"No time selected"),row("Booking status",state.appointment==="booked"?"Confirmed in demo":"Not booked")];
    case "waiting-room":return [row("Scheduled time",state.slot||"No time selected"),row("Queue",state.appointment==="booked"?"Demo check-in available":"Waiting for a demo booking")];
    case "live-visit":return [row("Connection",statusFor(findScreen(key)!,state)!),row("Camera",state.camera?"On in demo · no hardware access":"Off"),row("Microphone",state.microphone?"Unmuted in demo · no hardware access":"Muted")];
    case "summary":return [row("Clinician-approved sample","Routine follow-up was discussed. No clinical advice in this example."),row("Acknowledgement",state.summary?"Read in demo":"Not yet acknowledged")];
    case "checkout":return [row("Selected route",state.payment||"None"),row("Price and eligibility","No verified amount or benefit")];
    case "notifications":{
      const filter=state.filters[key];
      const hidden=(filter==="Unread only"&&state.read)||(filter==="Read only"&&!state.read);
      return hidden?[]:[row(state.read?"Read":"Unread","Example appointment reminder")];
    }
    case "records":return ["Prescriptions","Lab results"].includes(state.filters[key]??"") ? [] : [row("Consultation","Sample clinician follow-up")];
    case "prescriptions":return state.filters[key]==="Completed"?[row("Completed","Fictional prescription record · no medication instructions")]:[];
    case "lab-requests":return state.lab&&state.filters[key]!=="Completed"?[row("Awaiting appointment",state.lab)]:[];
    case "book-lab":return state.lab?[row("Demo request",state.lab)]:[];
    case "care-team":return state.filters[key]==="Delegated access"?[]:[row("Demo clinician","Assigned for the example appointment")];
    case "settings":return state.settings?[row("Saved for the demo",state.settings)]:[];
    case "consent-center":return state.consent?[row("Example decision",state.consent)]:[];
    case "support":return state.support?[row("Request previewed","No ticket was created")]:[];
    case "account":return [row("Session",state.signedIn?"Signed in to demo":"Demo session not signed in"),row("Patient MFA",state.mfa?"Enabled in demo":"Not enabled")];
    case "fulfillment":return [row("Order status","No paid or authorized order"),row("Selected preference",state.filters[key]||"Not selected")];
    case "provider-options":return [row("Provider display name","Example Partner"),row("Protected details","Unavailable")];
    default:
      return findScreen(key)?.id.startsWith("MED-MIN-")&&state.filters[key]
        ? [row("Selected fixture",state.filters[key]), ...(key==="minor-growth"?[row("Series","Illustrative observations only")]:[])] : [];
  }
}
export function emptyFor(key:string):string|null {
  return ({prescriptions:"No prescriptions match this example filter.", "lab-requests":"No matching demo lab requests. You can start a demo request.",records:"No records match this filter.","specialist-directory":"No fictional specialist matches this filter.","minor-care-summary":"No released pediatric follow-up in this fixture.","minor-access-audit":"No audit events match this fixture.",notifications:"No matching updates.", "care-team":"No delegated access in this demo."} as Record<string,string>)[key]??null;
}

export const recoveryModes=["Loading","Empty","Partial data","Request error","Offline","Unauthorized","Forbidden","Expired","Pending","Cancelled","Success","Warning"] as const;
export type RecoveryMode=typeof recoveryModes[number];
export function recoveryCopy(mode:RecoveryMode):{body:string;retry:string;readonly:boolean} {
  const copy:Record<RecoveryMode,string>={
    Loading:"No unconfirmed data is shown while the request is loading.",
    Empty:"No records are available in this test state.",
    "Partial data":"Some information could not be loaded. Do not rely on incomplete results.",
    "Request error":"The test request failed. Your current draft has not been submitted.",
    Offline:"Offline test state. Your draft stays on this screen; no request was sent.",
    Unauthorized:"The session is not available. Review account recovery before retrying.",
    Forbidden:"This account is not allowed to open the requested information.",
    Expired:"The session or action has expired. Recover access or try again.",
    Pending:"The test request is awaiting confirmation. Nothing is counted as completed.",
    Cancelled:"The test request was cancelled. No irreversible action was taken.",
    Success:"A successful response is modeled. No service was contacted.",
    Warning:"Review the named scenario before you continue. Safety guidance remains available."
  };
  return {body:copy[mode],retry:["Unauthorized","Forbidden","Expired","Cancelled"].includes(mode)?"Return to normal demo":"Retry in demo",readonly: mode!=="Success"&&mode!=="Warning"};
}
export function growthSeries(state:UIState):readonly {label:string;value:number}[] {
  if(accessFor("minor-growth",state))return [];
  switch(state.filters["minor-growth"]){
    case "Height timeline":return [{label:"Example visit 1",value:52},{label:"Example visit 2",value:65},{label:"Example visit 3",value:72}];
    case "Weight timeline":return [{label:"Example visit 1",value:42},{label:"Example visit 2",value:50},{label:"Example visit 3",value:56}];
    case "Temperature observations":return [{label:"Example visit 1",value:54},{label:"Example visit 2",value:52},{label:"Example visit 3",value:57}];
    default:return [];
  }
}

/** Local route identities, shared by the Next route table and Expo navigation.
 * Existing liveWeb destinations are metadata; local routes never call them to
 * simulate a transition or act on an authenticated session.
 */
export const patientPath=(key:string):string|null => findScreen(key) ? "/patient/"+key : null;
export function patientKeyFromPath(path:string):string|null {
  if(!/^\/patient\/[a-z][a-z0-9-]*\/?$/.test(path))return null;
  const key=path.split("/")[2]!;
  return findScreen(key)?key:null;
}
export type PatientDestination={kind:"screen";key:string}|{kind:"directory"};
export type PatientHistory=readonly PatientDestination[];
export const startPatientHistory:PatientHistory=[{kind:"screen",key:"dashboard"}];
export function patientDestination(history:PatientHistory):PatientDestination {
  return history.at(-1)??startPatientHistory[0]!;
}
export function pushPatientDestination(history:PatientHistory,next:PatientDestination):PatientHistory {
  if(next.kind==="screen"&&!findScreen(next.key))return history;
  const current=patientDestination(history);
  if(current.kind===next.kind&&(next.kind==="directory"||
    (current.kind==="screen"&&next.key===current.key)))return history;
  return [...history.slice(-39),next];
}
export function popPatientDestination(history:PatientHistory):PatientHistory {
  return history.length>1?history.slice(0,-1):history;
}
