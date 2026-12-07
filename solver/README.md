# Room Optimization Service

Serviço de otimização global da alocação de salas, implementado com Google OR-Tools CP-SAT.

## O que otimiza

Para todas as aulas do horário selecionado, o solver procura uma atribuição conjunta de salas. Considera:

- **Restrições obrigatórias:** capacidade suficiente, todas as características/equipamentos exigidos e ausência de duas aulas simultâneas na mesma sala.
- **Preferências:** respeitar o tipo de sala pedido, manter a sala atual quando continua válida e evitar salas excessivamente grandes.
- **Sem solução:** uma aula pode ficar explicitamente sem sala, com a respetiva razão, em vez de receber uma sala inválida.

O solver de salas não altera horários nem docentes. A sua responsabilidade é a atribuição global de salas. O serviço disponibiliza também um endpoint temporal separado para os cenários ad-hoc.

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

## Endpoints

### `POST /solve/rooms`

Recebe as aulas, salas e os respetivos requisitos. Os horários são enviados como timestamps Unix em milissegundos. A resposta inclui o estado do solver, a atribuição de cada aula e as aulas que ficaram sem sala.

Pedidos de sala que não tenham sido mapeados para tipos/características reconhecidos são tratados de forma conservadora: o solver preserva uma sala existente (se tiver capacidade suficiente) ou deixa a aula sem sala para revisão manual. Não escolhe uma sala nova com base num requisito desconhecido.

### `POST /solve/shift-time`

Recebe um conjunto de aulas a deslocar e as aulas fixas com as quais podem existir conflitos. O solver escolhe um único deslocamento comum, em minutos, para todas as aulas móveis.

- Mantém cada ocorrência no mesmo dia e preserva a duração.
- Testa deslocamentos em intervalos de 15 minutos, por omissão entre -8 e +8 horas.
- Respeita a janela diária das 08:00 às 22:00.
- Evita sobreposições com o mesmo docente, sala, turno ou coorte de estudantes.
- Permite que os dois grupos irmãos criados por um desdobramento decorram em paralelo quando têm docentes e salas diferentes.
- Minimiza o valor absoluto do deslocamento; em caso de empate, prefere a alternativa mais cedo.

A API devolve `INFEASIBLE` quando não encontra um deslocamento comum que satisfaça todas as restrições.

A integração com o Next.js é ativada através da variável `ROOM_SOLVER_URL`.
