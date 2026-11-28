"""Gera pedidos históricos de ETA com a mesma janela dos casos oficiais."""

import argparse
from collections import defaultdict
import csv
from datetime import datetime, timezone
from importlib.util import module_from_spec, spec_from_file_location
import json
import os
from pathlib import Path


HORIZONTE_SEGUNDOS = 20 * 60


def carregar_script_oficial():
    dados = os.environ.get("MOBILIDADE_DIR") or Path(__file__).resolve().parent / "dados" / "mobilidade"
    caminho = Path(dados) / "scripts" / "chegadas_observadas.py"
    spec = spec_from_file_location("chegadas_oficiais", caminho)
    modulo = module_from_spec(spec)
    spec.loader.exec_module(modulo)
    return modulo


def ler_gps_ate(caminho, instante, oficial):
    gps = defaultdict(list)
    ultimo_minuto = None
    with oficial.abre_gps(str(caminho)) as arquivo:
        for linha in arquivo:
            minuto = json.loads(linha)
            recebido_em = oficial.ts(minuto["minuto_utc"])
            ultimo_minuto = recebido_em if ultimo_minuto is None else max(ultimo_minuto, recebido_em)
            if instante is None:
                dia = datetime.fromtimestamp(recebido_em, timezone.utc)
                instante = dia.replace(hour=14, minute=10, second=0, microsecond=0).timestamp()
            if recebido_em >= instante:
                continue
            for registro in minuto["registros"]:
                if (
                    not registro.get("datetime")
                    or registro.get("latitude") is None
                    or registro.get("longitude") is None
                ):
                    continue
                observado_em = oficial.ts(registro["datetime"])
                if observado_em >= instante or not recebido_em - 600 <= observado_em <= recebido_em + 120:
                    continue
                gps[registro["id_veiculo"]].append(
                    (
                        observado_em,
                        registro["latitude"],
                        registro["longitude"],
                        registro.get("shape_id") or "",
                        registro.get("servico") or "",
                        registro.get("modo") or "",
                        recebido_em,
                    )
                )
    return instante, gps, ultimo_minuto


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--gps", required=True, type=Path)
    parser.add_argument("--gtfs", required=True, type=Path)
    parser.add_argument("--saida", required=True, type=Path)
    parser.add_argument("--instante", help="Instante em ISO 8601. Padrão: 14:10 UTC do dia do GPS.")
    args = parser.parse_args()

    instante = None
    if args.instante:
        try:
            data = datetime.fromisoformat(args.instante.replace("Z", "+00:00"))
        except ValueError:
            parser.error("--instante deve ser um horário ISO 8601 com fuso.")
        if data.tzinfo is None or data.microsecond:
            parser.error("--instante deve incluir fuso e ter precisão de segundos inteiros.")
        instante = data.timestamp()

    oficial = carregar_script_oficial()
    instante, gps, ultimo_minuto = ler_gps_ate(args.gps, instante, oficial)
    if not gps:
        parser.error("O GPS não contém registros disponíveis antes do instante pedido.")
    if ultimo_minuto + 60 < instante + HORIZONTE_SEGUNDOS:
        parser.error("O GPS histórico precisa cobrir os 20 minutos após o instante pedido.")

    pontos, sequencias, tracados, _ = oficial.carrega_gtfs(args.gtfs)
    pedidos = oficial.posicoes(gps, pontos, sequencias, tracados, [instante])
    if not pedidos:
        parser.error("Nenhum veículo ativo tem pontos compatíveis com o GTFS.")
    feitos = set()
    with args.saida.open("w", newline="", encoding="utf-8") as arquivo:
        escritor = csv.writer(arquivo)
        escritor.writerow(["feita_em", "id_veiculo", "servico", "stop_id", "stop_name", "chegada_prevista"])
        for horario, veiculo, servico, _, _, ponto, nome in sorted(pedidos):
            chave = (horario, veiculo, ponto)
            if chave not in feitos:
                escritor.writerow([oficial.iso(horario), veiculo, servico, ponto, nome, ""])
                feitos.add(chave)
    print(f"{len(feitos):,} pedidos em {oficial.iso(instante)}: {args.saida}")


if __name__ == "__main__":
    main()
