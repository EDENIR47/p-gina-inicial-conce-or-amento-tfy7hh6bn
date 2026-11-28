import { describe, it, expect } from 'vitest'
import { parseAiJson, isValidJson, AiJsonError, AI_JSON_INCOMPLETE_MESSAGE } from './aiJson'

describe('parseAiJson — resposta válida', () => {
  it('faz parse de JSON puro', () => {
    expect(parseAiJson<{ a: number }>('{"a": 1}')).toEqual({ a: 1 })
  })

  it('faz parse de JSON dentro de cerca de código markdown', () => {
    const raw = 'Aqui está:\n```json\n{"workName": "Obra", "stages": []}\n```'
    expect(parseAiJson<{ workName: string }>(raw).workName).toBe('Obra')
  })

  it('faz parse de JSON cercado de texto explicativo', () => {
    const raw = 'Segue o orçamento: {"stages": [{"code": "01"}]} — qualquer dúvida me avise.'
    expect(parseAiJson<{ stages: unknown[] }>(raw).stages).toHaveLength(1)
  })
})

describe('parseAiJson — resposta truncada (caso do usuário v0.0.188)', () => {
  const truncado =
    '{"workName":"Casa","clientName":"","stages":[{"code":"01","name":"01. SERVIÇOS PRELIMINARES","services":[{"code":"01.01","description":"Locação da obra","unit":"m²","quantity":0,"composition":{"code":"CONCE-001","description":"Locação","specialty":"Preliminares","unit":"m²","source":"CONCE","inputs":[{"code":"MO-001","description":"Topógrafo","unit":"h","category":"mao_de_obra","coefficient":0.5,"unitCost":0},{"code":"MAT-001","description":"Estaca de madeira","unit":"un","category":"material","coefici'

  it('repara array cortado no meio de uma propriedade', () => {
    const parsed = parseAiJson<{
      stages: Array<{ services: Array<{ composition: { inputs: unknown[] } }> }>
    }>(truncado)
    expect(parsed.stages).toHaveLength(1)
    expect(parsed.stages[0].services[0].composition.inputs).toHaveLength(2)
  })

  it('repara corte logo após uma vírgula', () => {
    const raw = '{"a": [1, 2, 3'
    expect(parseAiJson<{ a: number[] }>(raw).a).toEqual([1, 2, 3])
  })

  it('repara corte dentro de uma string aberta', () => {
    const raw = '{"stages":[{"code":"01","name":"01. SERVIÇOS PRELI'
    const parsed = parseAiJson<{ stages: Array<{ code: string }> }>(raw)
    expect(parsed.stages).toHaveLength(1)
    expect(parsed.stages[0].code).toBe('01')
  })

  it('repara corte em propriedade sem valor ("chave": sem valor)', () => {
    const raw =
      '{"workName":"Obra","stages":[{"code":"01","services":[{"code":"01.01","description":"X","unit":"m'
    const parsed = parseAiJson<{ stages: unknown[] }>(raw)
    expect(parsed.stages).toHaveLength(1)
  })

  it('repara vírgula pendente antes do fim', () => {
    const raw = '{"a": 1, "stages": [],'
    expect(parseAiJson<{ a: number }>(raw).a).toBe(1)
  })
})

describe('parseAiJson — falhas amigáveis', () => {
  it('lança AiJsonError com mensagem em português para lixo puro', () => {
    try {
      parseAiJson('isto não é json de forma alguma')
      expect.unreachable('deveria ter lançado')
    } catch (err) {
      expect(err).toBeInstanceOf(AiJsonError)
      expect((err as AiJsonError).message).not.toMatch(/Expected|position/i)
      expect((err as AiJsonError).message.length).toBeGreaterThan(10)
    }
  })

  it('lança mensagem amigável para string vazia', () => {
    expect(() => parseAiJson('   ')).toThrow(AI_JSON_INCOMPLETE_MESSAGE)
  })

  it('nunca vaza o erro técnico do JSON.parse', () => {
    const brutos = ['{"a": 1 1 1}', '---', '{"stages": [}]', 'erro interno do servidor']
    for (const raw of brutos) {
      try {
        parseAiJson(raw)
      } catch (err) {
        expect((err as Error).message).not.toMatch(/position|column|line \d+/i)
      }
    }
  })
})

describe('isValidJson', () => {
  it('confirma JSON válido e rejeita inválido', () => {
    expect(isValidJson('{"a":1}')).toBe(true)
    expect(isValidJson('{"a":1')).toBe(false)
  })
})
