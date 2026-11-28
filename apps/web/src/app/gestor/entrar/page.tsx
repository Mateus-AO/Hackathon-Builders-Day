import type { Metadata } from "next";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { readSessionValue, SESSION_COOKIE } from "@/lib/gestor/session";
import { GestorLogin } from "../gestor-app";
import "../gestor.css";

export const metadata: Metadata = { title: "koé · Entrar no Gestor Público" };
export const dynamic = "force-dynamic";

export default async function EntrarPage() {
  if (readSessionValue((await cookies()).get(SESSION_COOKIE)?.value)) redirect("/gestor");
  return <GestorLogin />;
}
