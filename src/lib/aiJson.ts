/**
 * Parsing resiliente da resposta JSON da IA (v0.0.188).
 *
 * O usuário relatou: "Expected ',' or ']' after array element in JSON at
 * position 9962 (line 308 column 16)" — a resposta do modelo veio cortada no
 * meio de um array e o JSON.parse quebrou com erro técnico cru.
 *
 * Estratégia, em ordem:
 *  1. Extrair o objeto JSON da resposta (o modelo pode cercá-lo de texto,
 *     cercas de código markdown etc.);
 *  2. Tentar JSON.parse direto;
 *  3. Tentar reparo de JSON truncado: fechar strings/arrays/objetos abertos,
 *     remover vírgula pendente, descartar propriedade incompleta (chave sem
 *     valor) e aparar qualquer elemento incompleto no fim;
 *  4. Se nada funcionar, lançar AiJsonError com mensagem CLARA em português —
 *     nunca o erro técnico cru do JSON.parse.
 */

export class AiJsonError extends Error {
  readonly recoverable: boolean
  constructor(message: string, recoverable = true) {
    super(message)
    this.name = 'AiJsonError'
    this.recoverable = recoverable
  }
}

export const AI_JSON_INCOMPLETE_MESSAGE =
  'A resposta da IA veio incompleta. Tente novamente ou simplifique o prompt.'

const AI_GENERIC_ERROR_MESSAGE = 'Não foi possível processar a resposta da IA. Tente novamente.'

/** Mensagem amigável em pt-BR para qualquer falha de parsing da resposta da IA. */
export function friendlyAiParseError(_err: unknown): string {
  return AI_GENERIC_ERROR_MESSAGE
}

/** Remove cercas de código markdown e texto ao redor, deixando só o miolo JSON. */
function stripCodeFence(raw: string): string {
  const fenceMatch = raw.match(/```(?:json)?\s*([\s\S]*?)```/i)
  const candidate = fenceMatch ? fenceMatch[1] : raw
  return candidate.trim()
}

/**
 * Localiza o início do objeto JSON mais relevante: primeiro '{' que abre um
 * objeto com "stages" — se não houver, o primeiro '{' ou '[' da resposta.
 */
function findJsonStart(text: string): number {
  const stagesIdx = text.indexOf('"stages"')
  if (stagesIdx >= 0) {
    const braceIdx = text.lastIndexOf('{', stagesIdx)
    if (braceIdx >= 0) return braceIdx
  }
  const firstBrace = text.indexOf('{')
  const firstBracket = text.indexOf('[')
  if (firstBrace < 0 && firstBracket < 0) return -1
  if (firstBrace < 0) return firstBracket
  if (firstBracket < 0) return firstBrace
  return Math.min(firstBrace, firstBracket)
}

interface ScanState {
  inString: boolean
  escape: boolean
  stack: StackEntry[]
}

interface StackEntry {
  char: '{' | '['
  /** Índice do caractere de abertura na string. */
  index: number
}

/** Percorre o texto de `start` e devolve o estado ao final dele. */
function scan(text: string, start: number): ScanState {
  const state: ScanState = { inString: false, escape: false, stack: [] }
  for (let i = start; i < text.length; i++) {
    const ch = text[i]
    if (state.inString) {
      if (state.escape) {
        state.escape = false
      } else if (ch === '\\') {
        state.escape = true
      } else if (ch === '"') {
        state.inString = false
      }
      continue
    }
    if (ch === '"') {
      state.inString = true
    } else if (ch === '{' || ch === '[') {
      state.stack.push({ char: ch, index: i })
    } else if (ch === '}' || ch === ']') {
      const last = state.stack[state.stack.length - 1]
      if (last && ((ch === '}' && last.char === '{') || (ch === ']' && last.char === '['))) {
        state.stack.pop()
      } else if (last) {
        // Fechamento casado com abertura errada — resposta malformada.
        state.stack.pop()
      }
    }
  }
  return state
}

/**
 * Repara JSON truncado: fecha strings/arrays/objetos abertos, remove vírgula
 * pendente, descarta propriedade incompleta ("chave": sem valor) e aparar
 * qualquer elemento incompleto no fim do último array/objeto aberto.
 * Retorna null quando não há como reparar.
 */
function repairTruncated(source: string): string | null {
  let s = source.trim()
  if (!s) return null
  const start = findJsonStart(s)
  if (start < 0) return null
  s = s.slice(start)

  const state = scan(s, 0)

  // Recorte até a última posição útil (dentro de string aberta, corta na
  // abertura da string incompleta).
  if (state.inString) {
    // Encontra a abertura da string em que a resposta cortou.
    let openIdx = -1
    for (let i = s.length - 1; i >= 0; i--) {
      const ch = s[i]
      if (ch === '"' && (i === 0 || s[i - 1] !== '\\')) {
        // Verifica se essa aspa abre uma string não fechada.
        openIdx = i
        break
      }
    }
    if (openIdx < 0) return null
    s = s.slice(0, openIdx)
  }

  // Remove vírgula pendente no fim (lista cortada logo após uma vírgula).
  s = s.replace(/,\s*$/, '')

  // Descarta uma propriedade incompleta: `"chave"` sem os dois-pontos/valor
  // (ou `"chave":` já sem valor). Ex.: { "a": 1, "b"  →  { "a": 1 }
  const propTail = s.match(/,\s*"[^"]*"(?:\s*:?)?\s*$/)
  if (propTail && propTail.index !== undefined) {
    s = s.slice(0, propTail.index)
  }

  // Descarta um valor incompleto após ':' (objeto/array/número cortado).
  // Ex.: { "a": [1, 2 →  { "a": [ → fecha como []
  const valueTail = s.match(/:\s*[[{]?\s*[\d.,eE+-]*\s*$/)
  if (valueTail && valueTail.index !== undefined) {
    // Só aparar se o que sobra não é um valor já completo seguido de lixo.
    const after = s.slice(valueTail.index + 1)
    if (/^[[{]?\s*[\d.,eE+-]*\s*$/.test(after)) {
      s = s.slice(0, valueTail.index)
    }
  }

  // Remove vírgulas pendentes novamente (o aparar acima pode expor uma).
  s = s.replace(/,\s*$/, '')

  if (!s) return null

  const finalState = scan(s, 0)
  const closers: string[] = []
  if (finalState.inString) closers.push('"')
  // Fecha do topo para a base da pilha.
  for (let i = finalState.stack.length - 1; i >= 0; i--) {
    closers.push(finalState.stack[i].char === '{' ? '}' : ']')
  }
  return s + closers.reverse().join('')
}

/** Tenta reparar também fechando o recorte em posições anteriores (recuo incremental). */
function repairWithBackoff(source: string): string | null {
  const direct = repairTruncated(source)
  if (direct && isValidJson(direct)) return direct
  const start = findJsonStart(source)
  if (start < 0) return null
  const body = source.slice(start)
  // Recua em passos crescentes procurando um corte válido (o truncamento pode
  // ter deixado um token parcial, ex.: "quantit" sem aspas).
  const step = 64
  for (let cut = body.length - 1; cut > Math.max(2, body.length - 8192); cut -= step) {
    const attempt = repairTruncated(body.slice(0, cut))
    if (attempt && isValidJson(attempt)) return attempt
  }
  return null
}

export function isValidJson(text: string): boolean {
  try {
    JSON.parse(text)
    return true
  } catch (_) {
    return false
  }
}

/**
 * Extrai e interpreta o JSON retornado pela IA com reparo automático de
 * truncamento. Lança AiJsonError (mensagem em português) em caso de falha.
 */
export function parseAiJson<T = unknown>(raw: string): T {
  const text = typeof raw === 'string' ? raw : ''
  if (!text.trim()) {
    throw new AiJsonError(AI_JSON_INCOMPLETE_MESSAGE)
  }
  const stripped = stripCodeFence(text)
  const start = findJsonStart(stripped)
  if (start < 0) {
    throw new AiJsonError(AI_JSON_INCOMPLETE_MESSAGE)
  }
  const candidate = stripped.slice(start)

  // 1) Parse direto.
  try {
    return JSON.parse(candidate) as T
  } catch (_) {
    // segue para o reparo
  }

  // 2) Reparo do truncamento.
  const repaired = repairWithBackoff(candidate)
  if (repaired) {
    try {
      return JSON.parse(repaired) as T
    } catch (_) {
      // segue para o erro amigável
    }
  }

  throw new AiJsonError(AI_JSON_INCOMPLETE_MESSAGE)
}
