"""Triagem do Nível 3: um LLM avalia cada alerta e uma pessoa decide.

  python triagem_eventos.py avaliar                     # LLM preenche a recomendação
  python triagem_eventos.py revisar --operador "Nome"   # pessoa aceita, ajusta ou rejeita
  python triagem_eventos.py resumo                      # concordância entre IA e operador

O detector (`regras-gps-gtfs-v1`) é determinístico; a triagem usa um modelo de linguagem,
registrado em cada linha. A chamada usa a CLI `claude` já autenticada, sem ferramentas e
fora do repositório, então o modelo só vê o texto dos eventos.

`avaliado_em` e `decidido_em` são o relógio real; `detectado_em`, em eventos.csv, é o
horário simulado do replay. Linhas sem `decisao_humana` ainda aguardam o operador.
"""

import argparse
import csv
import datetime as dt
import json
import os
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

PASTA = Path(__file__).resolve().parent
COLUNAS = ["id_evento", "avaliado_em", "modelo_triagem", "confianca_triagem", "recomendacao",
           "texto_sugerido", "justificativa", "decisao_humana", "operador", "decidido_em", "texto_final"]
MODELO_PADRAO = "claude-sonnet-5-5"
LOTE = 8
TEXTO_MAXIMO = 240

INSTRUCOES = """Você faz a triagem de alertas de ônibus do Rio antes de um operador humano decidir.
Os alertas são candidatos gerados por regras automáticas sobre GPS e GTFS; nada foi confirmado
pela SMTR. Para cada alerta, decida se vale avisar o público.

Critérios:
- avisar quando o problema muda de forma relevante a espera ou o trajeto do passageiro e a
  evidência sustenta isso;
- nao_avisar quando a evidência é fraca, o efeito para o passageiro é pequeno (por exemplo, um
  comboio isolado sem intervalo longo atrás), há explicação provável nos dados (falha de GPS,
  veículo fora de operação, tempo programado irreal) ou o alerta repete outro da mesma lista;
- a confiança do detector é heurística: avalie a evidência por conta própria;
- use somente o que está nos alertas. Não invente previsão de chegada, causa, rua ou desvio.
  Não tente identificar a data real nem os veículos: os dados podem ser anonimizados.

Campos da resposta, um objeto por alerta:
- id_evento: copiado do alerta;
- confianca_triagem: número de 0 a 1, a chance de o problema ser real e relevante;
- recomendacao: "avisar" ou "nao_avisar";
- texto_sugerido: se avisar, aviso em português para o passageiro com linha e ponto ou sentido,
  até 200 caracteres, sem código de veículo; se nao_avisar, "";
- justificativa: uma ou duas frases citando os dados que pesaram.

Responda somente com um array JSON, sem texto antes ou depois."""


def agora():
    return dt.datetime.now(dt.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def limpar(texto):
    """Uma linha só, sem prefixo que uma planilha interpretaria como fórmula."""
    return " ".join(str(texto).split()).lstrip("=+-@ ")


def ler(caminho):
    if not Path(caminho).exists():
        return []
    with open(caminho, encoding="utf-8-sig", newline="") as f:
        return list(csv.DictReader(f))


def gravar(linhas, caminho):
    temporario = Path(f"{caminho}.tmp")
    with temporario.open("w", encoding="utf-8", newline="") as f:
        escritor = csv.DictWriter(f, COLUNAS)
        escritor.writeheader()
        escritor.writerows(linhas)
    os.replace(temporario, caminho)


def chamar_claude(prompt, modelo):
    """Devolve (texto da resposta, identificador do modelo que respondeu)."""
    executavel = shutil.which("claude")
    if not executavel:
        raise RuntimeError("CLI `claude` não encontrada no PATH.")
    comando = [executavel, "-p", "--model", modelo, "--safe-mode", "--tools", "",
               "--strict-mcp-config", "--disable-slash-commands", "--no-session-persistence",
               "--output-format", "json"]
    with tempfile.TemporaryDirectory() as vazio:
        saida = subprocess.run(comando, input=prompt, cwd=vazio, capture_output=True,
                               encoding="utf-8", timeout=300)
    try:
        resposta = json.loads(saida.stdout)
    except json.JSONDecodeError:
        raise RuntimeError(f"claude saiu com código {saida.returncode}: "
                           f"{(saida.stderr or saida.stdout).strip()[:500]}") from None
    if saida.returncode or resposta.get("is_error"):
        raise RuntimeError(f"claude falhou: {str(resposta.get('result'))[:500]}")
    usados = resposta.get("modelUsage") or {}
    if not usados:
        raise RuntimeError("A resposta não informa qual modelo foi usado.")
    return resposta["result"], max(usados, key=lambda m: usados[m].get("outputTokens", 0))


def interpretar(texto, ids):
    """Valida a resposta do modelo. Levanta ValueError se faltar ou sobrar algo."""
    inicio, fim = texto.find("["), texto.rfind("]")
    if inicio < 0 or fim < inicio:
        raise ValueError("a resposta não contém um array JSON")
    itens = json.loads(texto[inicio:fim + 1])
    avaliacoes = {}
    for item in itens:
        if not isinstance(item, dict) or item.get("id_evento") not in ids:
            raise ValueError(f"item inesperado: {str(item)[:200]}")
        identificador = item["id_evento"]
        recomendacao = item.get("recomendacao")
        confianca = item.get("confianca_triagem")
        sugerido = limpar(item.get("texto_sugerido") or "")
        justificativa = limpar(item.get("justificativa") or "")
        if recomendacao not in ("avisar", "nao_avisar"):
            raise ValueError(f"{identificador}: recomendacao inválida {recomendacao!r}")
        if isinstance(confianca, bool) or not isinstance(confianca, (int, float)) or not 0 <= confianca <= 1:
            raise ValueError(f"{identificador}: confianca_triagem inválida {confianca!r}")
        if recomendacao == "avisar" and not 0 < len(sugerido) <= TEXTO_MAXIMO:
            raise ValueError(f"{identificador}: texto_sugerido vazio ou longo demais")
        if not justificativa:
            raise ValueError(f"{identificador}: sem justificativa")
        avaliacoes[identificador] = {
            "confianca_triagem": f"{confianca:.2f}", "recomendacao": recomendacao,
            "texto_sugerido": sugerido if recomendacao == "avisar" else "",
            "justificativa": justificativa}
    if set(avaliacoes) != set(ids) or len(itens) != len(ids):
        raise ValueError("a resposta não traz exatamente um item por alerta")
    return avaliacoes


def avaliar(caminho_eventos, caminho_decisoes, modelo=MODELO_PADRAO, chamar=chamar_claude):
    eventos = ler(caminho_eventos)
    if not eventos:
        raise SystemExit(f"Sem eventos em {caminho_eventos}. Rode o detector_eventos.py antes.")
    decisoes = ler(caminho_decisoes)
    feitos = {d["id_evento"] for d in decisoes}
    # Alertas da mesma linha juntos, para o modelo perceber repetições.
    pendentes = sorted((e for e in eventos if e["id_evento"] not in feitos),
                       key=lambda e: (e["servico"], e["detectado_em"], e["id_evento"]))
    for inicio in range(0, len(pendentes), LOTE):
        lote = pendentes[inicio:inicio + LOTE]
        ids = [e["id_evento"] for e in lote]
        alertas = [{k: v for k, v in e.items() if k != "modelo_detector"} for e in lote]
        prompt = f"{INSTRUCOES}\n\nAlertas:\n{json.dumps(alertas, ensure_ascii=False, indent=1)}\n"
        for tentativa in (1, 2):
            texto, usado = chamar(prompt, modelo)
            try:
                avaliacoes = interpretar(texto, ids)
                break
            except ValueError as erro:
                if tentativa == 2:
                    raise SystemExit(f"Resposta inválida duas vezes; lote não gravado: {erro}") from None
                print(f"Resposta inválida ({erro}); tentando de novo.", file=sys.stderr)
        if any(usado == e["modelo_detector"] for e in lote):
            raise SystemExit("O modelo de triagem precisa ser diferente do detector.")
        momento = agora()
        for identificador in ids:
            decisoes.append({**dict.fromkeys(COLUNAS, ""), "id_evento": identificador,
                             "avaliado_em": momento, "modelo_triagem": usado,
                             **avaliacoes[identificador]})
        gravar(decisoes, caminho_decisoes)
        print(f"{min(inicio + LOTE, len(pendentes))}/{len(pendentes)} alertas avaliados por {usado}.")
    if not pendentes:
        print("Nenhum alerta pendente de avaliação.")


def decidir(linha, perguntar):
    """Pergunta ao operador. Devolve (decisão, texto final), "pular" ou "sair"."""
    avisa = linha["recomendacao"] == "avisar"
    opcoes = "[a]ceitar, a[j]ustar, [r]ejeitar" if avisa else "[a]ceitar, [r]ejeitar e escrever um aviso"
    while True:
        escolha = perguntar(f"{opcoes}, [p]ular, [s]air: ").strip().lower()
        if escolha in ("p", "s"):
            return "pular" if escolha == "p" else "sair"
        if escolha == "a":
            return "aceitou", linha["texto_sugerido"] if avisa else ""
        if escolha == "r" and avisa:
            return "rejeitou", ""
        if (escolha == "j" and avisa) or (escolha == "r" and not avisa):
            texto = limpar(perguntar("Texto do aviso (vazio para voltar): "))
            if 0 < len(texto) <= TEXTO_MAXIMO:
                return ("ajustou" if avisa else "rejeitou"), texto
            if texto:
                print(f"Texto com {len(texto)} caracteres; o limite é {TEXTO_MAXIMO}.")
        else:
            print("Opção inválida.")


def revisar(caminho_eventos, caminho_decisoes, operador, perguntar=input):
    eventos = {e["id_evento"]: e for e in ler(caminho_eventos)}
    decisoes = ler(caminho_decisoes)
    pendentes = [d for d in decisoes if not d["decisao_humana"] and d["id_evento"] in eventos]
    if not pendentes:
        print("Nada para revisar. Rode `avaliar` se houver eventos novos.")
        return
    for numero, linha in enumerate(pendentes, 1):
        e = eventos[linha["id_evento"]]
        print(f"\n[{numero}/{len(pendentes)}] {e['id_evento']}  {e['tipo']}  linha {e['servico']}  "
              f"{e['detectado_em']} (horário simulado)\n  {e['descricao']}\n"
              f"  Evidência: {e['evidencia']}\n  Detector: {e['modelo_detector']} "
              f"(confiança {e['confianca']})\n"
              f"  IA ({linha['modelo_triagem']}, confiança {linha['confianca_triagem']}): "
              f"{linha['recomendacao']}\n  Texto sugerido: {linha['texto_sugerido'] or '-'}\n"
              f"  Justificativa: {linha['justificativa']}")
        resposta = decidir(linha, perguntar)
        if resposta == "sair":
            break
        if resposta == "pular":
            continue
        linha["decisao_humana"], linha["texto_final"] = resposta
        linha["operador"], linha["decidido_em"] = operador, agora()
        gravar(decisoes, caminho_decisoes)
    resumo(caminho_decisoes)


def resumo(caminho_decisoes):
    decisoes = ler(caminho_decisoes)
    decididas = [d for d in decisoes if d["decisao_humana"]]
    print(f"\n{len(decididas)} de {len(decisoes)} alertas avaliados já têm decisão humana.")
    if decididas:
        aceitas = sum(d["decisao_humana"] == "aceitou" for d in decididas)
        mesma = sum(d["decisao_humana"] in ("aceitou", "ajustou") for d in decididas)
        print(f"Aceitos sem mudança: {aceitas}/{len(decididas)} ({aceitas / len(decididas):.0%}). "
              f"Mesma recomendação (aceitos ou ajustados): {mesma}/{len(decididas)} "
              f"({mesma / len(decididas):.0%}).")


def main():
    for fluxo in (sys.stdout, sys.stderr):
        fluxo.reconfigure(errors="replace")
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--eventos", default=PASTA / "eventos.csv")
    parser.add_argument("--decisoes", default=PASTA / "decisoes.csv")
    comandos = parser.add_subparsers(dest="comando", required=True)
    comandos.add_parser("avaliar").add_argument("--modelo", default=MODELO_PADRAO)
    comandos.add_parser("revisar").add_argument("--operador", required=True, help="nome de quem decide")
    comandos.add_parser("resumo")
    args = parser.parse_args()
    if args.comando == "avaliar":
        avaliar(args.eventos, args.decisoes, args.modelo)
    elif args.comando == "revisar":
        # A decisão é de uma pessoa: sem terminal interativo, nada é gravado.
        if not sys.stdin.isatty():
            raise SystemExit("`revisar` exige um terminal interativo com o operador humano.")
        if not args.operador.strip():
            raise SystemExit("Informe o nome do operador.")
        try:
            revisar(args.eventos, args.decisoes, limpar(args.operador))
        except (KeyboardInterrupt, EOFError):
            print("\nRevisão interrompida; as decisões já tomadas estão salvas.")
    else:
        resumo(args.decisoes)


if __name__ == "__main__":
    main()
