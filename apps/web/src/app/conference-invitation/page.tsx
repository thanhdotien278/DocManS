import { T } from "@/lib/i18n";
import { ConferenceInvitationResponse } from "@/components/conferences/conference-invitation-response";

export default function ConferenceInvitationPage() {
  return <main className="content auth-loading"><section className="page-section"><div className="page-heading"><p className="eyebrow"><T>{"Hội nghị khoa học"}</T></p><h1><T>{"Thư mời tham dự hội nghị"}</T></h1></div><ConferenceInvitationResponse /></section></main>;
}
