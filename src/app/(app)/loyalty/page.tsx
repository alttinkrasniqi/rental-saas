import { redirect } from "next/navigation";
export default function LoyaltyRedirect() {
  redirect("/marketing?tab=loyalty");
}
