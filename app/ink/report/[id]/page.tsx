import type { Metadata } from "next";
import InkReportLoader from "./InkReportLoader";

export const metadata: Metadata = {
  title: "Forensic Report — AI Ink",
};

export default async function InkReportPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  return <InkReportLoader id={(await params).id} />;
}
