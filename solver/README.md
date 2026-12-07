# Room Optimization Service

Serviço de otimização global da alocação de salas, implementado com Google OR-Tools CP-SAT.

## O que otimiza

Para todas as aulas do horário selecionado, o solver procura uma atribuição conjunta de salas. Considera:

- **Restrições obrigatórias:** capacidade suficiente, todas as características/equipamentos exigidos e ausência de duas aulas simultâneas na mesma sala.
- **Preferências:** respeitar o tipo de sala pedido, manter a sala atual quando continua válida e evitar salas excessivamente grandes.
- **Sem solução:** uma aula pode ficar explicitamente sem sala, com a respetiva razão, em vez de receber uma sala inválida.

O solver não altera horários nem docentes nesta fase. A sua responsabilidade é a atribuição global de salas.

## Executar localmente

Requer Python 3.10 ou superior.

```bash
cd solver
python -m venv .venv
# Windows PowerShell:
.venv\Scripts\Activate.ps1
# Git Bash:
source .venv/Scripts/activate
pip install -r requirements.txt
uvicorn app.main:app --reload --host 127.0.0.1 --port 8000
```

Verificação de saúde: http://127.0.0.1:8000/health  
Documentação da API: http://127.0.0.1:8000/docs

## Executar testes

```bash
pytest -q
```

## Docker

A partir da pasta `solver`:

```bash
docker build -t iscte-room-solver .
docker run --rm -p 8000:8000 iscte-room-solver
```

## Endpoint

`POST /solve/rooms`

Recebe aulas, salas e os respetivos requisitos. Os horários são enviados como timestamps Unix em milissegundos. A resposta inclui o estado do solver, a atribuição de cada aula e as aulas que ficaram sem sala.

A integração com o Next.js é ativada através da variável `ROOM_SOLVER_URL`.
