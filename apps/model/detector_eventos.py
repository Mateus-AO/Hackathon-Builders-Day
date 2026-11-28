"""Detector de eventos do Nível 2, por regras determinísticas sobre GPS e GTFS.

O GPS é reproduzido minuto a minuto: no instante T só entram registros com `datetime` e
`minuto_utc` anteriores a T. `detectado_em` é o primeiro T em que a regra pôde disparar.
Todo evento é um candidato, com evidência e confiança heurística (não calibrada).

Regras:
  desvio   registros consecutivos a mais de 60 m do traçado (e de qualquer outro traçado
           da linha), depois de o veículo ter rodado no trajeto.
  atraso   trecho recente percorrido em bem mais tempo do que o previsto no `stop_times.txt`.
  comboio  dois veículos do mesmo traçado a menos de 2 min em 3 pontos.
  buraco   tempo sem passagem no ponto maior que o dobro da referência: a mediana observada
           ou o intervalo programado no `frequencies.txt`, o que for maior.
"""

import argparse
import bisect
import collections
import csv
import hashlib
import io
import json
import math
import os
import statistics
import zipfile
from importlib.util import module_from_spec, spec_from_file_location
from pathlib import Path

import numpy as np

MODELO = "regras-gps-gtfs-v1"
COLUNAS = ["id_evento", "detectado_em", "tipo", "servico", "id_veiculo", "stop_id",
           "descricao", "evidencia", "confianca", "modelo_detector"]
PASTA = Path(__file__).resolve().parent
DADOS = Path(os.environ.get("MOBILIDADE_DIR") or PASTA / "dados" / "mobilidade")

FORA_M = 60                 # afastamento do traçado que conta como fora do trajeto
DESVIO_REGISTROS = 6
DESVIO_SEGUNDOS = 90
DESVIO_MOVIMENTO_M = 200    # veículo parado fora do traçado costuma ser garagem
DESVIO_NO_TRAJETO = 5       # registros no trajeto antes de um desvio valer
DESVIO_TERMINAL_M = 500     # manobras nas pontas do traçado não contam
ATRASO_JANELA_S = 900
ATRASO_EXCESSO_S = 300
ATRASO_RAZAO = 1.5
COMBOIO_S = 120
COMBOIO_PONTOS = 3
BURACO_INTERVALOS = 3       # intervalos anteriores necessários para ter mediana
BURACO_FATOR = 2.0
BURACO_MINIMO_S = 600
BURACO_ESPERA_S = 900       # um buraco por traçado a cada 15 min
PONTAS = 2                  # pontos iniciais e finais ignorados (terminais)


def oficial():
    caminho = DADOS / "scripts" / "chegadas_observadas.py"
    if not caminho.exists():
        raise SystemExit(f"Não achei {caminho}. Defina MOBILIDADE_DIR (ver apps/model/README.md).")
    spec = spec_from_file_location("chegadas_oficiais", caminho)
    modulo = module_from_spec(spec)
    spec.loader.exec_module(modulo)
    return modulo


class Tracado:
    """Um shape do GTFS com seus pontos ordenados e o tempo planejado até cada um."""

    def __init__(self, shape_id, linha, xyd, pontos, planejado, destino="", intervalos=()):
        self.id, self.linha, self.xyd, self.destino = shape_id, linha, xyd, destino
        self.pontos = pontos          # [(stop_sequence, stop_id, nome, distancia_m)]
        self.planejado = planejado    # segundos desde o primeiro ponto, um por ponto
        self.intervalos = intervalos  # [(inicio_s, fim_s, headway_s)] em hora local
        self.dist = [p[3] for p in pontos]
        self.total = float(xyd[2][-1])

    def tempo_planejado(self, distancia):
        return float(np.interp(distancia, self.dist, self.planejado))

    def proximo(self, distancia):
        return self.pontos[min(bisect.bisect_right(self.dist, distancia), len(self.pontos) - 1)]

    def interior(self, indice):
        return PONTAS <= indice < len(self.pontos) - PONTAS

    def headway(self, hora_local_s):
        for inicio, fim, intervalo in self.intervalos:
            if inicio <= hora_local_s < fim:
                return intervalo
        return None


def segundos(hhmmss):
    h, m, s = map(int, hhmmss.split(":"))
    return h * 3600 + m * 60 + s


def carregar_gtfs(caminho, base, linhas=None, hora_referencia=10 * 3600 + 1800):
    """Um traçado por shape, usando a viagem de sábado vigente na hora de referência."""
    with zipfile.ZipFile(caminho) as z:
        def ler(nome):
            with z.open(nome) as f:
                yield from csv.DictReader(io.TextIOWrapper(f, "utf-8-sig"))

        sabado = {r["service_id"] for r in ler("calendar.txt") if r["saturday"] == "1"}
        intervalos = collections.defaultdict(list)
        for r in ler("frequencies.txt"):
            intervalos[r["trip_id"]].append(
                (segundos(r["start_time"]), segundos(r["end_time"]), int(r["headway_secs"])))
        viagens = collections.defaultdict(list)
        for r in ler("trips.txt"):
            if r["shape_id"] and (not linhas or r["trip_short_name"] in linhas):
                viagens[r["shape_id"]].append(r)
        # O frequencies.txt reparte as faixas de horário entre várias viagens do mesmo traçado.
        faixas = {s: tuple(sorted({f for v in vs if v["service_id"] in sabado for f in intervalos[v["trip_id"]]}))
                  for s, vs in viagens.items()}

        def preferencia(v):
            vigente = any(i <= hora_referencia < f for i, f, _ in intervalos[v["trip_id"]])
            return (v["service_id"] not in sabado, not vigente, v["trip_id"])

        escolhidas = {s: min(vs, key=preferencia) for s, vs in viagens.items()}
        por_viagem = {v["trip_id"]: s for s, v in escolhidas.items()}
        paradas = {r["stop_id"]: (r["stop_name"], float(r["stop_lat"]), float(r["stop_lon"]))
                   for r in ler("stops.txt")}
        horarios = collections.defaultdict(list)
        for r in ler("stop_times.txt"):
            shape = por_viagem.get(r["trip_id"])
            if shape:
                horarios[shape].append((int(r["stop_sequence"]), r["stop_id"], segundos(r["arrival_time"])))
        vertices = collections.defaultdict(list)
        for r in ler("shapes.txt"):
            if r["shape_id"] in escolhidas:
                vertices[r["shape_id"]].append(
                    (int(r["shape_pt_sequence"]), float(r["shape_pt_lat"]), float(r["shape_pt_lon"])))

    tracados = {}
    for shape, viagem in escolhidas.items():
        if len(vertices[shape]) < 2 or not horarios[shape]:
            continue
        v = np.array([(p[1], p[2]) for p in sorted(vertices[shape])])
        x, y = base.xy(v[:, 0], v[:, 1])
        d = np.concatenate([[0], np.cumsum(np.hypot(np.diff(x), np.diff(y)))])
        pontos = base.pontos_no_shape([(n, s) for n, s, _ in horarios[shape]], paradas, (x, y, d))
        if len(pontos) < 2 * PONTAS + 1:
            continue
        chegada = {n: t for n, _, t in horarios[shape]}
        inicio = chegada[pontos[0][0]]
        tracados[shape] = Tracado(
            shape, viagem["trip_short_name"], (x, y, d), pontos,
            [chegada[p[0]] - inicio for p in pontos], viagem["trip_headsign"],
            faixas[shape])
    return tracados


class Veiculo:
    def __init__(self):
        self.ultimo_t = None
        self.reiniciar(None)

    def reiniciar(self, shape):
        self.shape = shape
        self.prev = None          # distância no traçado do último registro no trajeto
        self.pt = None            # instante desse registro, se não houve saída do trajeto
        self.no_trajeto = 0
        self.percorrido = 0.0
        self.vistos = set()
        self.fora = []            # [(t, x, y, afastamento)]
        self.desvio_emitido = False
        self.historico = collections.deque()  # [(t, distância)] para o atraso
        self.atraso_emitido = False


class Detector:
    def __init__(self, tracados, base, fonte="gps"):
        self.tracados, self.base, self.fonte = tracados, base, fonte
        self.por_linha = collections.defaultdict(list)
        for tracado in tracados.values():
            self.por_linha[tracado.linha].append(tracado)
        self.veiculos = collections.defaultdict(Veiculo)
        self.passagens = collections.defaultdict(list)     # (shape, i) -> [(t, veículo)]
        self.pares = collections.defaultdict(dict)         # (shape, par) -> {i: (t1, v1, t2, v2)}
        self.comboios = set()
        self.buracos = set()
        self.ultimo_buraco = {}
        self.sem_tracado = collections.defaultdict(collections.deque)  # linha -> [(t, x, y)]
        self.desvios = []         # [(t, linha, veículo, x, y)]
        self.pendentes = []
        self.eventos = []
        self.agora = None

    def minuto(self, recebido_em, registros):
        """Processa um minuto recebido; o instante simulado é o fim desse minuto."""
        self.agora = recebido_em + 60
        validos = self.pendentes
        for r in registros:
            if not r.get("datetime") or r.get("latitude") is None or r.get("longitude") is None:
                continue
            t = self.base.ts(r["datetime"])
            if recebido_em - 600 <= t <= recebido_em + 120:   # relógio errado ou reenvio antigo
                validos.append((t, str(r.get("id_veiculo")), r))
        self.pendentes = [v for v in validos if v[0] >= self.agora]
        for t, veiculo, r in sorted((v for v in validos if v[0] < self.agora), key=lambda v: v[:2]):
            self.registro(t, veiculo, r)
        self.verificar_buracos()

    def registro(self, t, vid, r):
        estado = self.veiculos[vid]
        if estado.ultimo_t is not None and t <= estado.ultimo_t:
            return                                            # repetido ou fora de ordem
        intervalo = None if estado.ultimo_t is None else t - estado.ultimo_t
        estado.ultimo_t = t
        x, y = (float(v) for v in self.base.xy(r["latitude"], r["longitude"]))
        tracado = self.tracados.get(r.get("shape_id") or "")
        if tracado is None:
            estado.reiniciar(None)
            fila = self.sem_tracado[str(r.get("servico") or "")]
            fila.append((t, x, y))
            while fila and fila[0][0] < t - 3600:
                fila.popleft()
            return
        if estado.shape != tracado.id or (intervalo or 0) > 600:
            estado.reiniciar(tracado.id)
        distancia, afastamento = self.base.projeta(x, y, tracado.xyd, estado.prev)
        distancia, afastamento = float(distancia), float(afastamento)
        if afastamento > FORA_M:
            estado.pt = None
            estado.historico.clear()
            self.verificar_desvio(t, vid, x, y, afastamento, estado, tracado)
            return
        estado.fora, estado.desvio_emitido = [], False
        if estado.prev is not None and distancia < estado.prev - 400:     # nova volta
            estado.vistos, estado.pt, estado.atraso_emitido = set(), None, False
            estado.historico.clear()
        if estado.pt is not None and 0 < t - estado.pt <= 90 and 0 < distancia - estado.prev <= 1500:
            estado.percorrido += distancia - estado.prev
            primeiro = bisect.bisect_right(tracado.dist, estado.prev)
            ultimo = bisect.bisect_right(tracado.dist, distancia)
            for i in range(primeiro, ultimo):
                if i not in estado.vistos:
                    estado.vistos.add(i)
                    f = (tracado.dist[i] - estado.prev) / (distancia - estado.prev)
                    self.passagem(tracado, i, estado.pt + f * (t - estado.pt), vid)
        estado.prev, estado.pt = distancia, t
        estado.no_trajeto += 1
        self.verificar_atraso(t, vid, distancia, estado, tracado)

    def emitir(self, tipo, linha, vid, stop_id, descricao, evidencia, confianca, chave):
        identificador = hashlib.sha1("|".join(
            map(str, (MODELO, self.fonte, tipo, linha, vid, stop_id, *chave))).encode()).hexdigest()[:10]
        self.eventos.append({
            "id_evento": f"ev-{identificador}", "detectado_em": self.base.iso(self.agora),
            "tipo": tipo, "servico": linha, "id_veiculo": vid, "stop_id": stop_id,
            "descricao": descricao, "evidencia": f"{self.fonte}: {evidencia}",
            "confianca": f"{min(max(confianca, 0.05), 0.95):.2f}", "modelo_detector": MODELO})

    def hora(self, t):
        return self.base.iso(t)[11:]

    def verificar_desvio(self, t, vid, x, y, afastamento, estado, tracado):
        # Perto de outro traçado da mesma linha: sentido informado errado, não desvio.
        for outro in self.por_linha[tracado.linha]:
            if outro.id != tracado.id and float(self.base.projeta(x, y, outro.xyd)[1]) <= FORA_M:
                estado.fora = []
                return
        if estado.fora and t - estado.fora[-1][0] > 90:
            estado.fora = []
        estado.fora.append((t, x, y, afastamento))
        fora = estado.fora
        if (estado.desvio_emitido or estado.no_trajeto < DESVIO_NO_TRAJETO or estado.prev is None
                or not DESVIO_TERMINAL_M < estado.prev < tracado.total - DESVIO_TERMINAL_M
                or len(fora) < DESVIO_REGISTROS or t - fora[0][0] < DESVIO_SEGUNDOS):
            return
        movimento = max(math.hypot(p[1] - fora[0][1], p[2] - fora[0][2]) for p in fora)
        if movimento < DESVIO_MOVIMENTO_M:
            return
        estado.desvio_emitido = True
        maximo = max(p[3] for p in fora)
        duracao = t - fora[0][0]
        apoio = next((d for d in reversed(self.desvios)
                      if d[1] == tracado.linha and d[2] != vid and t - d[0] <= 3600
                      and math.hypot(d[3] - x, d[4] - y) <= 300), None)
        self.desvios.append((t, tracado.linha, vid, x, y))
        confianca = (0.4 + 0.25 * min(1, (maximo - FORA_M) / 240)
                     + 0.15 * min(1, (duracao - DESVIO_SEGUNDOS) / 180) + (0.15 if apoio else 0))
        ponto = tracado.proximo(estado.prev)
        evidencia = (f"{len(fora)} registros seguidos de {vid} a mais de {FORA_M} m do traçado "
                     f"{tracado.id}, de {self.hora(fora[0][0])} a {self.hora(t)}; afastamento máximo "
                     f"{maximo:.0f} m; deslocamento fora do traçado {movimento:.0f} m")
        if apoio:
            evidencia += f"; {apoio[2]}, da mesma linha, também saiu do trajeto a menos de 300 m, às {self.hora(apoio[0])}"
        self.emitir(
            "desvio", tracado.linha, vid, ponto[1],
            f"Veículo da linha {tracado.linha} (destino {tracado.destino}) fora do traçado por "
            f"{duracao:.0f} s, antes do ponto {ponto[2]}.",
            evidencia, confianca, (round(fora[0][0]),))

    def verificar_atraso(self, t, vid, distancia, estado, tracado):
        historico = estado.historico
        if historico and t - historico[-1][0] > 180:
            historico.clear()
        if not tracado.dist[PONTAS - 1] < distancia < tracado.dist[-PONTAS - 1]:
            historico.clear()                                 # parada em terminal não é atraso
            return
        historico.append((t, distancia))
        while t - historico[0][0] > ATRASO_JANELA_S:
            historico.popleft()
        if estado.atraso_emitido or estado.percorrido < 500:
            return
        t0, d0 = historico[0]
        real = t - t0
        previsto = max(0.0, tracado.tempo_planejado(distancia) - tracado.tempo_planejado(d0))
        excesso = real - previsto
        if excesso < ATRASO_EXCESSO_S or real < ATRASO_RAZAO * previsto:
            return
        estado.atraso_emitido = True
        avanco = distancia - d0
        confianca = 0.5 + 0.3 * min(1, (excesso - ATRASO_EXCESSO_S) / 600) + (0.1 if avanco >= 200 else -0.15)
        ponto = tracado.proximo(distancia)
        situacao = "quase parado" if avanco < 200 else "lento"
        self.emitir(
            "atraso", tracado.linha, vid, ponto[1],
            f"Veículo da linha {tracado.linha} (destino {tracado.destino}) {situacao} antes do ponto "
            f"{ponto[2]}: {excesso / 60:.1f} min além do planejado no trecho recente.",
            f"{vid} no traçado {tracado.id} avançou {avanco:.0f} m entre {self.hora(t0)} e "
            f"{self.hora(t)} ({real / 60:.1f} min); o stop_times.txt prevê {previsto / 60:.1f} min "
            f"para o mesmo trecho", confianca, (round(t0),))

    def passagem(self, tracado, i, t, vid):
        lista = self.passagens[(tracado.id, i)]
        posicao = bisect.bisect_left(lista, (t, vid))
        vizinhos = lista[max(0, posicao - 1):posicao + 1]
        lista.insert(posicao, (t, vid))
        if not tracado.interior(i):
            return
        for t_outro, outro in vizinhos:
            if outro == vid or abs(t - t_outro) >= COMBOIO_S:
                continue
            par = (tracado.id, frozenset((vid, outro)))
            primeiro, segundo = sorted([(t_outro, outro), (t, vid)])
            juntos = self.pares[par]
            juntos[i] = (*primeiro, *segundo)
            recentes = sorted((k, v) for k, v in juntos.items() if t - v[2] <= 900)
            if par in self.comboios or len(recentes) < COMBOIO_PONTOS:
                continue
            self.comboios.add(par)
            amostra = recentes[-COMBOIO_PONTOS:]
            diferencas = [v[2] - v[0] for _, v in amostra]
            confianca = 0.6 + 0.3 * (1 - statistics.mean(diferencas) / COMBOIO_S)
            nome, stop_id = tracado.pontos[i][2], tracado.pontos[i][1]
            self.emitir(
                "comboio", tracado.linha, segundo[1], stop_id,
                f"Dois veículos da linha {tracado.linha} (destino {tracado.destino}) com "
                f"{segundo[0] - primeiro[0]:.0f} s de diferença no ponto {nome}, juntos em "
                f"{len(recentes)} pontos.",
                f"traçado {tracado.id}; " + "; ".join(
                    f"ponto {tracado.pontos[k][1]}: {v[1]} às {self.hora(v[0])} e {v[3]} às "
                    f"{self.hora(v[2])}" for k, v in amostra),
                confianca, (primeiro[1], round(primeiro[0])))

    def verificar_buracos(self):
        candidatos = collections.defaultdict(list)
        for (shape, i), lista in self.passagens.items():
            tracado = self.tracados[shape]
            if not tracado.interior(i) or len(lista) <= BURACO_INTERVALOS:
                continue
            intervalos = [b[0] - a[0] for a, b in zip(lista, lista[1:])]
            mediana = statistics.median(intervalos)
            ultimo_t, lider = lista[-1]
            programado = tracado.headway((ultimo_t - 3 * 3600) % 86400) or 0   # Rio é UTC-3
            limite = max(BURACO_FATOR * max(mediana, programado), BURACO_MINIMO_S)
            espera = self.agora - ultimo_t
            # Só no momento em que o limite é ultrapassado, para não repetir alerta velho.
            if limite < espera <= limite + 120 and (shape, lider) not in self.buracos:
                candidatos[shape].append((len(lista), espera, i, mediana, programado, ultimo_t, lider))
        for shape, lista in candidatos.items():
            if self.agora - self.ultimo_buraco.get(shape, -math.inf) < BURACO_ESPERA_S:
                continue
            for _, espera, i, mediana, programado, ultimo_t, lider in sorted(lista, reverse=True):
                if self.emitir_buraco(self.tracados[shape], i, espera, mediana, programado, ultimo_t, lider):
                    self.buracos.add((shape, lider))
                    self.ultimo_buraco[shape] = self.agora
                    break

    def emitir_buraco(self, tracado, i, espera, mediana, programado, ultimo_t, lider):
        _, stop_id, nome, alvo = tracado.pontos[i]
        passaram = {v for t, v in self.passagens[(tracado.id, i)] if t >= ultimo_t}
        frente = self.veiculos[lider].prev if self.veiculos[lider].shape == tracado.id else None
        ativos = [(vid, e.prev) for vid, e in self.veiculos.items()
                  if e.shape == tracado.id and e.prev is not None and self.agora - e.ultimo_t <= 300]
        # Veículo entre o ponto e o líder sem passagem registrada: falha de cobertura.
        if frente is not None and any(alvo < d < frente and vid not in passaram for vid, d in ativos):
            return False
        x, y, d = tracado.xyd
        px, py = np.interp(alvo, d, x), np.interp(alvo, d, y)
        # Veículo da linha sem traçado válido perto do ponto pode ter passado sem gerar chegada.
        if any(t > ultimo_t and math.hypot(vx - px, vy - py) <= 100
               for t, vx, vy in self.sem_tracado.get(tracado.linha, ())):
            return False
        atras = max(((d_, vid) for vid, d_ in ativos if d_ < alvo and vid != lider), default=None)
        quantidade = len(self.passagens[(tracado.id, i)]) - 1
        referencia = max(mediana, programado)
        confianca = (0.45 + 0.2 * min(1, espera / referencia - BURACO_FATOR) + (0.1 if quantidade >= 5 else 0)
                     + (0.15 if programado else 0) - (0.1 if atras is None else 0))
        evidencia = (f"última passagem no ponto {stop_id} (traçado {tracado.id}) foi de {lider} às "
                     f"{self.hora(ultimo_t)}; nenhuma outra até {self.hora(self.agora)}; mediana de "
                     f"{quantidade} intervalos anteriores: {mediana / 60:.1f} min")
        if programado:
            evidencia += f"; intervalo programado no GTFS: {programado / 60:.0f} min"
        evidencia += (f"; veículo mais próximo antes do ponto: {atras[1]} a {alvo - atras[0]:.0f} m"
                      if atras else "; nenhum veículo com posição recente antes do ponto neste traçado")
        self.emitir(
            "buraco", tracado.linha, "", stop_id,
            f"Intervalo de {espera / 60:.0f} min sem ônibus da linha {tracado.linha} no ponto {nome}, "
            f"destino {tracado.destino}. O esperado é até {referencia / 60:.0f} min entre ônibus.",
            evidencia, confianca, (round(ultimo_t),))
        return True


def detectar(caminho_gps, tracados, base, linhas=None):
    """Reproduz um arquivo de GPS e devolve os eventos candidatos."""
    detector = Detector(tracados, base, Path(caminho_gps).name)
    anterior = None
    with base.abre_gps(str(caminho_gps)) as arquivo:
        for linha in arquivo:
            minuto = json.loads(linha)
            recebido_em = base.ts(minuto["minuto_utc"])
            if anterior is not None and recebido_em < anterior:
                raise SystemExit(f"{caminho_gps}: minutos fora de ordem; a reprodução não seria causal.")
            anterior = recebido_em
            registros = minuto["registros"]
            if linhas:
                registros = [r for r in registros if r.get("servico") in linhas]
            detector.minuto(recebido_em, registros)
    return detector.eventos


def selecionar(eventos, tipos=None, maximo=None):
    """Filtra para revisão humana: por tipo, as `maximo` de maior confiança, uma por linha.

    Olha a janela inteira, então serve para montar a fila do operador, não para tempo real.
    """
    eventos = [e for e in eventos if not tipos or e["tipo"] in tipos]
    if maximo is None:
        return eventos
    escolhidos, linhas = [], collections.defaultdict(set)
    for e in sorted(eventos, key=lambda e: (-float(e["confianca"]), e["detectado_em"], e["id_evento"])):
        if e["servico"] not in linhas[e["tipo"]] and len(linhas[e["tipo"]]) < maximo:
            linhas[e["tipo"]].add(e["servico"])
            escolhidos.append(e)
    return escolhidos


def gravar(eventos, caminho):
    temporario = Path(f"{caminho}.tmp")
    with temporario.open("w", encoding="utf-8", newline="") as f:
        escritor = csv.DictWriter(f, COLUNAS)
        escritor.writeheader()
        escritor.writerows(sorted(eventos, key=lambda e: (e["detectado_em"], e["id_evento"])))
    os.replace(temporario, caminho)


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--gps", nargs="+", default=[DADOS / "caso-adicional" / "gps.jsonl.gz"],
                        help="arquivos de GPS, um dia por arquivo (padrão: caso adicional)")
    parser.add_argument("--gtfs", default=DADOS / "referencias" / "gtfs_schedule.zip")
    parser.add_argument("--servico", nargs="+", help="restringe a estas linhas")
    parser.add_argument("--saida", default=PASTA / "eventos.csv")
    parser.add_argument("--tipo", nargs="+", choices=["atraso", "buraco", "comboio", "desvio"])
    parser.add_argument("--max-por-tipo", type=int,
                        help="por arquivo de GPS: os N de maior confiança de cada tipo, um por linha")
    parser.add_argument("--acrescentar", action="store_true", help="mantém os eventos já gravados em --saida")
    args = parser.parse_args()

    base = oficial()
    linhas = set(args.servico) if args.servico else None
    tracados = carregar_gtfs(args.gtfs, base, linhas)
    eventos = []
    if args.acrescentar and Path(args.saida).exists():
        with open(args.saida, encoding="utf-8", newline="") as f:
            eventos = list(csv.DictReader(f))
    for caminho in args.gps:
        eventos += selecionar(detectar(caminho, tracados, base, linhas), args.tipo, args.max_por_tipo)
    eventos = list({e["id_evento"]: e for e in eventos}.values())
    gravar(eventos, args.saida)
    contagem = collections.Counter(e["tipo"] for e in eventos)
    print(f"{len(eventos)} eventos candidatos em {args.saida}: " +
          ", ".join(f"{tipo} {n}" for tipo, n in sorted(contagem.items())))


if __name__ == "__main__":
    main()
