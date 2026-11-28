import type { Metadata } from "next";
import { GestorApp } from "./gestor-app";
import "./gestor.css";

export const metadata: Metadata = {
  title: "koé · Gestor Público",
  description: "Eventos detectados no GPS, triagem por IA, decisão do operador e interdições que mudam o roteamento.",
};

export default function GestorPage() {
  return <GestorApp />;
}
