routerAdd('POST', '/backend/v1/generate-budget', (e) => {
  try {
    const body = e.requestInfo().body || {}
    const prompt = body.prompt ? String(body.prompt).trim() : ''
    if (!prompt || prompt.length < 5) {
      return e.badRequestError('O prompt deve conter pelo menos 5 caracteres descrevendo a obra.')
    }

    const uf = body.uf ? String(body.uf).trim().toUpperCase() : ''
    const taxRegime = body.taxRegime ? String(body.taxRegime).trim() : ''

    // v0.0.188 — geração por prompt é SIMPLES: a IA apenas ORGANIZA a
    // estrutura do orçamento. Nenhuma pesquisa de preços (SINAPI, SICRO, web
    // ou outra plataforma) e nenhum valor monetário — quem precifica depois é
    // o engenheiro na planilha. Regra permanente da v0.0.187 preservada.
    let regimeLabel = ''
    if (taxRegime === 'simples_nacional') {
      regimeLabel = 'Simples Nacional (regime operacional CONCE)'
    } else if (taxRegime === 'com_desoneracao') {
      regimeLabel = 'Com desoneração (CPRB)'
    } else if (taxRegime && taxRegime !== 'sem_desoneracao') {
      regimeLabel = taxRegime
    }

    // Resolver ID de usuário para a persistência da conversa do agente
    let userId = e.auth?.id
    if (!userId) {
      try {
        const u = $app.findAuthRecordByEmail('users', 'engedenirsouza@gmail.com')
        userId = u.id
      } catch (err) {
        return e.json(500, { error: 'Usuário padrão de atendimento não localizado.' })
      }
    }

    const userMessage =
      'Organize a ESTRUTURA do orçamento (etapas, serviços, composições e insumos) para a seguinte obra civil:\n' +
      'PROMPT DO ENGENHEIRO: ' +
      prompt +
      '\n\n' +
      'DIRETRIZES INEGOCIÁVEIS:\n' +
      '- Apenas ORGANIZE a estrutura com base neste prompt e nas estruturas de orçamento da plataforma. NÃO pesquise, NÃO consulte tabelas de preços (SINAPI, SICRO, internet ou qualquer fonte externa) e NÃO preencha valor monetário algum.\n' +
      '- Todo insumo vem SEMPRE com unitCost: 0, source: "sem fonte — preencher manualmente" e sourceStatus: "sem_fonte". Os preços são digitados depois pelo engenheiro na plataforma.\n' +
      '- NÃO sugira BDI e NÃO invente cliente, endereço ou dados não informados: campos sem informação devem vir como string vazia "".\n' +
      '- Retorne APENAS o bloco JSON completo (não cortado), na estrutura especificada.'

    const result = $ai.agent('conce-budget-agent').chat({
      user_id: userId,
      conversation_id: body.conversation_id || null,
      message: userMessage,
    })

    return e.json(200, {
      conversation_id: result.conversation_id,
      content: result.content,
      citations: result.citations,
      message_id: result.message_id,
    })
  } catch (err) {
    if (err instanceof SkipAiConfigError) {
      return e.json(503, { error: 'Serviço de IA temporariamente indisponível no Skip Cloud.' })
    }
    if (err instanceof SkipAiAgentsError) {
      const status = err.status || 500
      return e.json(status, {
        error: status >= 500 ? 'Falha na execução do agente de IA.' : err.message,
      })
    }
    if (err instanceof SkipAiError) {
      const status = err.status || 502
      return e.json(status, {
        error: status >= 500 ? 'Serviço de IA em manutenção temporária.' : err.message,
      })
    }
    return e.json(500, {
      error: 'Erro interno ao processar a geração com IA. Tente novamente.',
    })
  }
})
