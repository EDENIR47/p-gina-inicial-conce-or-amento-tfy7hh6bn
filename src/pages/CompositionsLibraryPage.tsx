/**
 * CONCE — Serviço de Engenharia e Consultoria LTDA
 * Tela Principal da Biblioteca de Composições
 * Especialidades, CRUD completo, Duplicação, Versionamento e Importação SINAPI/SICRO
 */

import React, { useState, useMemo, useEffect } from 'react'
import {
  Calculator,
  Plus,
  Upload,
  Search,
  Filter,
  Copy,
  Edit2,
  Trash2,
  BookOpen,
  GitCommit,
  CheckCircle2,
  Database,
  Layers,
  FileSpreadsheet,
} from 'lucide-react'
import { BudgetComposition } from '@/types/budgetEngine'
import { SinapiCatalogItem } from '@/types/sinapi'
import {
  getStoredCompositions,
  saveStoredCompositions,
  propagateCompositionUpdateToBudgets,
  getRemovedCompositionInputs,
  purgeRemovedCompositionInputRecord,
} from '@/lib/budgetsStorage'
import { getConsolidatedSinapiCatalog, getSinapiImportMetadata } from '@/lib/sinapiStorage'
import { getCompositionDedupeKey, generateCompositionCode } from '@/lib/compositionDedupe'
import { getPbAuthSession, getCurrentPbUser, isPbAuthenticated } from '@/services/authService'
import {
  fetchAndMergeSharedCompositions,
  saveMergedCompositionsCache,
  pushLocalCompositionsToCloud,
} from '@/services/cloudCompositionsService'
import { syncEngine } from '@/services/syncEngine'
import { SPECIALTIES_LIST } from '@/lib/compositionsData'
import { calculateCompositionUnitCost } from '@/lib/budgetEngine'
import { formatCurrencyBRL } from '@/lib/formatters'
import { CompositionEditModal } from '@/components/budget/CompositionEditModal'
import { ImportCompositionsModal } from '@/components/budget/ImportCompositionsModal'
import { ImportSinapiTableModal } from '@/components/budget/ImportSinapiTableModal'
import { SinapiCatalogBrowser } from '@/components/budget/SinapiCatalogBrowser'
import { SyncSinapiApiModal } from '@/components/budget/SyncSinapiApiModal'
import { Globe } from 'lucide-react'

export const CompositionsLibraryPage: React.FC = () => {
  const [activeTab, setActiveTab] = useState<'conce' | 'sinapi'>('conce')
  const [compositions, setCompositions] = useState<BudgetComposition[]>(() =>
    getStoredCompositions(),
  )
  const [sinapiCatalog, setSinapiCatalog] = useState<SinapiCatalogItem[]>(() =>
    getConsolidatedSinapiCatalog(),
  )
  const [search, setSearch] = useState('')
  const [selectedSpecialty, setSelectedSpecialty] = useState('Todas')
  const [toastMessage, setToastMessage] = useState<string | null>(null)

  // Modais
  const [editModalState, setEditModalState] = useState<{
    isOpen: boolean
    composition: BudgetComposition | null
  }>({ isOpen: false, composition: null })

  // Total de itens removidos no histórico persistente
  const totalRemovedCount = useMemo(() => {
    return getRemovedCompositionInputs().length
  }, [compositions, editModalState.isOpen])

  const [isImportModalOpen, setIsImportModalOpen] = useState(false)
  const [isSinapiImportModalOpen, setIsSinapiImportModalOpen] = useState(false)
  const [isSyncSinapiApiModalOpen, setIsSyncSinapiApiModalOpen] = useState(false)

  // Biblioteca COMPARTILHADA: reconcilia e dispara pull compartilhado na montagem.
  // Reconciliação: se o usuário possui composições locais que ainda não estão
  // no cloud, sobe-as automaticamente sem duplicar. Em seguida, renderiza do
  // conjunto mesclado (local do usuário + cloud de todos).
  useEffect(() => {
    let mounted = true

    const runSharedSync = async () => {
      if (!isPbAuthenticated()) return
      try {
        // 1. Reconciliação de composições locais que ainda não subiram ao cloud
        await pushLocalCompositionsToCloud().catch(() => {})

        // 2. Puxa do cloud o catálogo completo de todos os colaboradores
        const { merged } = await fetchAndMergeSharedCompositions()
        if (mounted && Array.isArray(merged) && merged.length > 0) {
          saveMergedCompositionsCache(merged)
          setCompositions(merged)
        }
      } catch {
        /* se o cloud falhar, mantém o estado atual */
      }
    }

    runSharedSync()

    const handler = () => {
      if (mounted) {
        setCompositions(getStoredCompositions())
      }
    }
    if (typeof window !== 'undefined') {
      window.addEventListener('conce_compositions_updated', handler)
      return () => {
        mounted = false
        window.removeEventListener('conce_compositions_updated', handler)
      }
    }
    return () => {
      mounted = false
    }
  }, [])

  const showToast = (msg: string) => {
    setToastMessage(msg)
    setTimeout(() => setToastMessage(null), 3000)
  }

  // Salva no localStorage e state
  const updateCompositionsList = (newList: BudgetComposition[]) => {
    setCompositions(newList)
    saveStoredCompositions(newList)
  }

  const handleSaveComposition = (saved: BudgetComposition) => {
    const existingComp = compositions.find((c) => c.id === saved.id)
    const session = getPbAuthSession()
    const pbUser = getCurrentPbUser()
    const myId = pbUser?.id || ''

    // Composição de outro usuário (compartilhada) NÃO pode ser editada:
    // a regra API de update só permite ao dono. Oferece duplicar como cópia própria.
    if (
      existingComp &&
      (existingComp as any).createdByUserId &&
      (existingComp as any).createdByUserId !== myId
    ) {
      showToast(
        `A composição ${existingComp.code} foi criada por outro colaborador — use "Duplicar" para criar sua própria versão editável.`,
      )
      setEditModalState({ isOpen: false, composition: null })
      return
    }

    // Na criação, grava quem criou (campo user da coleção composicoes /
    // createdByUserId no cache local) — é o que sustenta a regra de update/delete.
    const compWithOwner: any = saved
    if (!compWithOwner.createdByUserId) {
      compWithOwner.createdByUserId = myId || undefined
      compWithOwner.createdByUserName = session?.name || pbUser?.email || undefined
    }

    // Prevenção de duplicatas (regra v0.0.189): já existe composição com a mesma
    // descrição normalizada + unidade + especialidade? Atualiza a existente em vez
    // de criar cópia (composição de outro usuário não é sobrescrita).
    const savedKey = getCompositionDedupeKey(saved)
    const duplicateTarget =
      !existingComp && savedKey
        ? compositions.find((c) => getCompositionDedupeKey(c) === savedKey)
        : undefined

    if (
      duplicateTarget &&
      (duplicateTarget as any).createdByUserId &&
      (duplicateTarget as any).createdByUserId !== myId
    ) {
      showToast(
        `Já existe a composição ${duplicateTarget.code} com esta descrição e unidade (criada por outro colaborador). Use "Duplicar" se precisar de uma versão própria.`,
      )
      setEditModalState({ isOpen: false, composition: null })
      return
    }

    const target = duplicateTarget || (existingComp ? saved : null)
    let updated: BudgetComposition[]
    if (target && target !== saved) {
      // Atualiza a composição existente preservando id/código/dono originais
      const mergedSave: any = {
        ...saved,
        id: target.id,
        code: target.code,
        createdByUserId: (target as any).createdByUserId || compWithOwner.createdByUserId,
        createdByUserName: (target as any).createdByUserName || compWithOwner.createdByUserName,
      }
      updated = compositions.map((c) => (c.id === target.id ? mergedSave : c))
      showToast(`Composição ${target.code} atualizada com sucesso!`)
      Object.assign(saved, mergedSave)
    } else if (existingComp) {
      updated = compositions.map((c) => (c.id === saved.id ? saved : c))
      showToast(`Composição ${saved.code} atualizada com sucesso!`)
    } else {
      // Nova composição: garante código com sufixo sequencial/único (nunca "CONCE-CPU-" vazio)
      const finalCode = generateCompositionCode(compWithOwner.code, updated)
      compWithOwner.code = finalCode
      compWithOwner.id = `comp-${Date.now()}`
      const nextList = [compWithOwner, ...compositions]
      updated = nextList
      showToast(`Composição ${finalCode} cadastrada com sucesso!`)
    }
    updateCompositionsList(updated)

    // Propaga a atualização para todos os serviços que usam esta composição nos orçamentos
    const { affectedBudgetsCount, affectedServicesCount } =
      propagateCompositionUpdateToBudgets(saved)

    if (affectedBudgetsCount > 0) {
      showToast(
        `Composição ${saved.code} atualizada! ${affectedServicesCount} item(ns) em ${affectedBudgetsCount} orçamento(s) recalculado(s).`,
      )
    }

    // Dispara evento customizado para que telas abertas (ex: BudgetsScreen) sincronizem os orçamentos
    if (typeof window !== 'undefined') {
      window.dispatchEvent(
        new CustomEvent('conce_budget_updated', {
          detail: { compositionCode: saved.code, affectedBudgetsCount },
        }),
      )
    }

    // Envia/enfileira no cloud (regra de criação com user atual ou update se for dono)
    syncEngine.enqueueCompositionSave(compWithOwner)
  }

  const handleDeleteComposition = (id: string, code: string) => {
    const target = compositions.find((c) => c.id === id)
    const myId = getCurrentPbUser()?.id || ''

    // Regra API: update/delete de composição só é permitido ao dono
    // (colaborador não apaga a composição de outro).
    if (target && (target as any).createdByUserId && (target as any).createdByUserId !== myId) {
      showToast(`A composição ${code} foi criada por outro colaborador — você não pode excluí-la.`)
      return
    }

    if (confirm(`Tem certeza que deseja excluir a composição ${code}?`)) {
      const updated = compositions.filter((c) => c.id !== id)
      updateCompositionsList(updated)
      showToast(`Composição ${code} excluída.`)

      // Enfileira exclusão no cloud
      syncEngine.enqueueCompositionDelete(id)
    }
  }

  const handleDuplicateComposition = (comp: BudgetComposition) => {
    const session = getPbAuthSession()
    const myId = getCurrentPbUser()?.id || ''
    const duplicated: any = {
      ...JSON.parse(JSON.stringify(comp)),
      id: `comp-${Date.now()}`,
      code: `${comp.code}-COP`,
      description: `${comp.description} (CÓPIA)`,
      version: 'v1.0',
      versionsHistory: [
        {
          version: 'v1.0',
          date: new Date().toISOString().split('T')[0],
          author: session?.name || session?.user || 'Eng. Edenir Souza da Rosa - CREA/RS-252397',
          changelog: `Duplicada a partir de ${comp.code} (${comp.version})`,
        },
      ],
      // A cópia é da conta logada — ela pode editar e excluir
      createdByUserId: myId || undefined,
      createdByUserName: session?.name || session?.user || undefined,
    }
    const updated = [duplicated, ...compositions]
    updateCompositionsList(updated)
    showToast(`Composição ${comp.code} duplicada com sucesso!`)

    // Enfileira para subir ao cloud imediatamente
    syncEngine.enqueueCompositionSave(duplicated)
  }

  const handleImportSuccess = (importedList: BudgetComposition[]) => {
    const session = getPbAuthSession()
    const myId = getCurrentPbUser()?.id || ''
    const stampedList = importedList.map((c) => ({
      ...c,
      createdByUserId: (c as any).createdByUserId || myId || undefined,
      createdByUserName:
        (c as any).createdByUserName || session?.name || session?.user || undefined,
    }))
    const updated = [...stampedList, ...compositions]
    updateCompositionsList(updated)
    showToast(`${stampedList.length} composições importadas com sucesso!`)

    // Enfileira as importadas para sincronização no cloud
    stampedList.forEach((c) => syncEngine.enqueueCompositionSave(c))
  }

  const handleSinapiTableImportSuccess = (result: {
    updatedCount: number
    createdCount: number
    totalCount: number
  }) => {
    // Recarrega o catálogo consolidado
    const updatedCatalog = getConsolidatedSinapiCatalog()
    setSinapiCatalog(updatedCatalog)
    showToast(
      `Tabela SINAPI importada: ${result.createdCount} novos, ${result.updatedCount} atualizados (${result.totalCount} no banco).`,
    )
  }

  const handleSinapiApiSyncSuccess = (result: {
    updatedCount: number
    createdCount: number
    totalCount: number
  }) => {
    const updatedCatalog = getConsolidatedSinapiCatalog()
    setSinapiCatalog(updatedCatalog)
    showToast(
      `Sincronização Oficial (API Orçamentador): ${result.createdCount} novos, ${result.updatedCount} atualizados (${result.totalCount} no banco).`,
    )
  }

  // Permite converter um item SINAPI diretamente em uma nova Composição CONCE
  const handleConvertSinapiToComposition = (item: SinapiCatalogItem) => {
    const newComp: BudgetComposition = {
      id: `comp-sinapi-${Date.now()}`,
      code: item.code,
      description: item.description,
      specialty: item.specialty || 'Geral',
      unit: item.unit,
      source: 'SINAPI',
      version: 'v1.0',
      versionsHistory: [
        {
          version: 'v1.0',
          date: new Date().toISOString().split('T')[0],
          author: 'Eng. Edenir Souza da Rosa - CREA/RS-252397',
          changelog: `Criada a partir do Catálogo SINAPI (${item.priceOrigin === 'importada_usuario' ? 'Tabela Usuário' : 'Ref. Embutida'})`,
        },
      ],
      inputs:
        item.compositionInputs && item.compositionInputs.length > 0
          ? item.compositionInputs.map((inp, idx) => ({
              id: `inp-gen-${idx}`,
              code: inp.code,
              description: inp.description,
              unit: inp.unit,
              category: inp.category,
              coefficient: inp.coefficient,
              unitCost: inp.unitCost,
              source: 'SINAPI',
              sourceStatus: 'valido',
            }))
          : [
              {
                id: `inp-base-${Date.now()}`,
                code: item.code,
                description: item.description,
                unit: item.unit,
                category: item.category,
                coefficient: 1.0,
                unitCost: item.referencePrice,
                source: 'SINAPI',
                sourceStatus: 'valido',
              },
            ],
    }

    setEditModalState({ isOpen: true, composition: newComp })
  }

  // Filtragem
  const filtered = compositions.filter((comp) => {
    const matchesSearch =
      comp.description.toLowerCase().includes(search.toLowerCase()) ||
      comp.code.toLowerCase().includes(search.toLowerCase()) ||
      comp.specialty.toLowerCase().includes(search.toLowerCase())

    const matchesSpecialty = selectedSpecialty === 'Todas' || comp.specialty === selectedSpecialty

    return matchesSearch && matchesSpecialty
  })

  return (
    <div className="space-y-6 sm:space-y-8 animate-fade-in pb-12">
      {/* Toast flutuante */}
      {toastMessage && (
        <div className="fixed top-20 right-6 z-50 animate-fade-in-down flex items-center gap-2 px-4 py-2.5 rounded-xl bg-[#171A1F] text-white shadow-xl border border-white/20 text-xs font-semibold">
          <CheckCircle2 className="w-4 h-4 text-[#FF6B1F]" />
          <span>{toastMessage}</span>
        </div>
      )}

      {/* Header da Página */}
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 border-b border-[#171A1F]/10 pb-5">
        <div>
          <div className="flex items-center gap-2 mb-1">
            <span className="px-2.5 py-0.5 rounded-full bg-[#294C87]/10 text-[#294C87] text-xs font-bold uppercase tracking-wider">
              Banco Técnico CONCE
            </span>
            <span className="text-xs text-[#171A1F]/50 hidden sm:inline">
              • Composições Unitárias de Custos (CPU)
            </span>
          </div>

          <h1 className="text-2xl sm:text-3xl lg:text-4xl font-extrabold text-[#171A1F] tracking-tight">
            Biblioteca de Composições
          </h1>

          <p className="text-sm sm:text-base text-[#171A1F]/70 mt-1">
            Catálogo completo de composições próprias da CONCE e referências SINAPI / SICRO.
          </p>
        </div>

        {/* Botões de Ação */}
        <div className="flex flex-wrap items-center gap-2.5">
          {activeTab === 'conce' ? (
            <>
              <button
                type="button"
                onClick={() => setIsImportModalOpen(true)}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-[#294C87]/30 bg-[#294C87]/10 hover:bg-[#294C87]/20 text-[#294C87] text-xs sm:text-sm font-bold transition-all cursor-pointer shadow-sm"
              >
                <Upload className="w-4 h-4 text-[#FF6B1F]" />
                <span>Importar CPU</span>
              </button>

              <button
                type="button"
                onClick={() => setEditModalState({ isOpen: true, composition: null })}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#FF6B1F] hover:bg-[#FF6B1F]/90 text-white text-xs sm:text-sm font-bold transition-all shadow-md cursor-pointer hover:-translate-y-0.5"
              >
                <Plus className="w-4 h-4" />
                <span>Nova Composição</span>
              </button>
            </>
          ) : (
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setIsSyncSinapiApiModalOpen(true)}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#FF6B1F] hover:bg-[#FF6B1F]/90 text-white text-xs sm:text-sm font-bold transition-all shadow-md cursor-pointer hover:-translate-y-0.5"
                title="Sincronizar acervo completo via API Orçamentador"
              >
                <Globe className="w-4 h-4" />
                <span>Sincronizar Oficial (API)</span>
              </button>

              <button
                type="button"
                onClick={() => setIsSinapiImportModalOpen(true)}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-[#294C87]/30 bg-[#294C87]/10 hover:bg-[#294C87]/20 text-[#294C87] text-xs sm:text-sm font-bold transition-all cursor-pointer shadow-sm"
                title="Importação manual de arquivo CSV ou JSON"
              >
                <FileSpreadsheet className="w-4 h-4" />
                <span>Importar CSV/JSON</span>
              </button>
            </div>
          )}
        </div>
      </div>

      {/* Abas Superiores: Composições CONCE vs Catálogo SINAPI */}
      <div className="flex items-center gap-2 border-b border-[#171A1F]/10 pb-2">
        <button
          type="button"
          onClick={() => setActiveTab('conce')}
          className={`inline-flex items-center gap-2 px-4 py-2.5 rounded-xl text-xs sm:text-sm font-bold transition-all ${
            activeTab === 'conce'
              ? 'bg-[#294C87] text-white shadow-md'
              : 'bg-white text-[#171A1F]/70 border border-[#171A1F]/15 hover:bg-[#171A1F]/5'
          }`}
        >
          <BookOpen className="w-4 h-4 text-[#FF6B1F]" />
          <span>Composições Próprias CONCE ({compositions.length})</span>
        </button>

        <button
          type="button"
          onClick={() => setActiveTab('sinapi')}
          className={`inline-flex items-center gap-2 px-4 py-2.5 rounded-xl text-xs sm:text-sm font-bold transition-all ${
            activeTab === 'sinapi'
              ? 'bg-[#294C87] text-white shadow-md'
              : 'bg-white text-[#171A1F]/70 border border-[#171A1F]/15 hover:bg-[#171A1F]/5'
          }`}
        >
          <Database className="w-4 h-4 text-[#FF6B1F]" />
          <span>Catálogo SINAPI ({sinapiCatalog.length} itens)</span>
          <span className="px-1.5 py-0.2 rounded-full bg-[#FF6B1F] text-white text-[10px] font-extrabold uppercase">
            Oficial
          </span>
        </button>
      </div>

      {/* Conteúdo da Aba Catálogo SINAPI */}
      {activeTab === 'sinapi' ? (
        <SinapiCatalogBrowser
          catalog={sinapiCatalog}
          onSelectToNewComposition={handleConvertSinapiToComposition}
          onOpenImportModal={() => setIsSinapiImportModalOpen(true)}
          onOpenSyncApiModal={() => setIsSyncSinapiApiModalOpen(true)}
          onCatalogCleaned={() => {
            const updated = getConsolidatedSinapiCatalog()
            setSinapiCatalog(updated)
            showToast('Itens de sincronização oficial removidos. Catálogo restaurado.')
          }}
        />
      ) : (
        <>
          {/* Barra de Filtros e Especialidades da Aba CONCE */}
          <div className="bg-white p-4 rounded-2xl border border-[#171A1F]/10 shadow-sm space-y-3">
            <div className="flex flex-col sm:flex-row gap-3">
              <div className="relative flex-1">
                <Search className="w-4 h-4 text-[#171A1F]/40 absolute left-3.5 top-3" />
                <input
                  type="text"
                  placeholder="Pesquisar por código, descrição ou especialidade..."
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  className="w-full pl-10 pr-4 py-2 rounded-xl bg-[#F8F9FA] border border-[#171A1F]/20 text-xs sm:text-sm focus:outline-none focus:border-[#294C87]"
                />
              </div>

              <div className="w-full sm:w-72">
                <select
                  value={selectedSpecialty}
                  onChange={(e) => setSelectedSpecialty(e.target.value)}
                  className="w-full px-3.5 py-2 rounded-xl bg-[#F8F9FA] border border-[#171A1F]/20 text-xs sm:text-sm font-semibold focus:outline-none focus:border-[#294C87] cursor-pointer"
                >
                  {SPECIALTIES_LIST.map((spec) => (
                    <option key={spec} value={spec}>
                      Especialidade: {spec}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {/* Especialidades Rápidas em Chips */}
            <div className="flex items-center gap-1.5 overflow-x-auto pb-1 text-xs">
              {SPECIALTIES_LIST.map((spec) => {
                const isSelected = selectedSpecialty === spec
                return (
                  <button
                    key={spec}
                    type="button"
                    onClick={() => setSelectedSpecialty(spec)}
                    className={`px-3 py-1 rounded-full whitespace-nowrap font-medium transition-all ${
                      isSelected
                        ? 'bg-[#294C87] text-white font-bold shadow-sm'
                        : 'bg-[#171A1F]/5 text-[#171A1F]/70 hover:bg-[#171A1F]/10'
                    }`}
                  >
                    {spec}
                  </button>
                )
              })}
            </div>
          </div>

          {/* Relação de Composições */}
          {filtered.length === 0 ? (
            <div className="bg-white rounded-2xl p-12 text-center border-2 border-dashed border-[#171A1F]/20 space-y-3">
              <BookOpen className="w-12 h-12 text-[#171A1F]/30 mx-auto" />
              <h4 className="text-base font-bold text-[#171A1F]">Nenhuma composição encontrada</h4>
              <p className="text-xs text-[#171A1F]/60 max-w-sm mx-auto">
                Tente outros termos de busca ou utilize o importador CSV/JSON para carregar seu
                banco SINAPI.
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-4">
              {filtered.map((comp) => {
                const unitCost = calculateCompositionUnitCost(comp)
                const latestHistory = comp.versionsHistory?.[0]
                const compRemovedItems = getRemovedCompositionInputs(comp.code || comp.id)

                return (
                  <div
                    key={comp.id}
                    className="bg-white rounded-[16px] p-5 shadow-[0_4px_20px_rgba(23,26,31,0.05)] border border-[#171A1F]/10 hover:border-[#294C87]/40 transition-all space-y-4"
                  >
                    <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                      <div className="space-y-1.5 flex-1 min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-mono text-xs font-extrabold px-2.5 py-0.5 rounded bg-[#294C87]/10 text-[#294C87]">
                            {comp.code}
                          </span>
                          <span className="text-[11px] font-bold px-2 py-0.5 rounded bg-[#171A1F]/5 text-[#171A1F]/80">
                            {comp.specialty}
                          </span>
                          <span className="text-[11px] font-bold px-2 py-0.5 rounded bg-[#FF6B1F]/15 text-[#FF6B1F]">
                            {comp.source} {comp.version}
                          </span>
                          <span className="text-xs text-[#171A1F]/70 font-semibold">
                            Unidade: <strong className="text-[#171A1F]">{comp.unit}</strong>
                          </span>
                          {((comp as any).createdByUserName ||
                            (comp.versionsHistory?.[0]?.author &&
                              comp.source !== 'SINAPI' &&
                              comp.source !== 'SICRO')) && (
                            <span
                              className="text-[11px] font-bold px-2 py-0.5 rounded bg-[#294C87]/10 text-[#294C87]"
                              title="Criador da composição na biblioteca da empresa"
                            >
                              Criada por:{' '}
                              {(comp as any).createdByUserName ||
                                comp.versionsHistory?.[0]?.author ||
                                'Equipe CONCE'}
                            </span>
                          )}
                          {compRemovedItems.length > 0 && (
                            <button
                              type="button"
                              onClick={() => setEditModalState({ isOpen: true, composition: comp })}
                              className="text-[11px] font-bold px-2 py-0.5 rounded bg-amber-100 text-amber-800 hover:bg-amber-200 transition-colors inline-flex items-center gap-1 cursor-pointer"
                              title={`${compRemovedItems.length} insumo(s) excluído(s) desta CPU. Clique para abrir e restaurar.`}
                            >
                              <span>{compRemovedItems.length} excluído(s)</span>
                              <span className="underline">Restaurar</span>
                            </button>
                          )}
                        </div>

                        <h3 className="text-sm sm:text-base font-bold text-[#171A1F] leading-snug">
                          {comp.description}
                        </h3>

                        {/* Dados de Versionamento e Autoria */}
                        {latestHistory && (
                          <div className="flex items-center gap-2 text-[11px] text-[#171A1F]/60">
                            <GitCommit className="w-3.5 h-3.5 text-[#294C87]" />
                            <span>
                              Versão {comp.version} em {latestHistory.date} por{' '}
                              <strong className="text-[#171A1F]">{latestHistory.author}</strong>
                            </span>
                            {latestHistory.changelog && (
                              <span className="italic text-[#171A1F]/50 hidden md:inline">
                                — "{latestHistory.changelog}"
                              </span>
                            )}
                          </div>
                        )}
                      </div>

                      {/* Custo Unitário e Ações */}
                      <div className="flex items-center sm:flex-col items-end justify-between sm:justify-start gap-3 border-t sm:border-t-0 border-[#171A1F]/10 pt-3 sm:pt-0">
                        <div className="text-left sm:text-right">
                          <span className="text-[10px] text-[#171A1F]/50 uppercase font-bold block">
                            Custo Base / {comp.unit}
                          </span>
                          <span className="text-xl sm:text-2xl font-extrabold text-[#FF6B1F] tracking-tight">
                            {formatCurrencyBRL(unitCost)}
                          </span>
                        </div>

                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => handleDuplicateComposition(comp)}
                            className="inline-flex items-center gap-1 px-2.5 py-2 rounded-lg bg-[#171A1F]/5 hover:bg-[#171A1F]/10 text-[#171A1F] text-xs font-semibold transition-colors"
                            title="Duplicar Composição como cópia própria"
                          >
                            <Copy className="w-4 h-4" />
                            <span className="hidden sm:inline">Duplicar</span>
                          </button>

                          {(() => {
                            const currentPbUserId = getCurrentPbUser()?.id || ''
                            const creatorId = (comp as any).createdByUserId
                            const isOwner =
                              Boolean(currentPbUserId) &&
                              (creatorId === currentPbUserId ||
                                (!creatorId && comp.source !== 'SINAPI' && comp.source !== 'SICRO'))

                            if (!isOwner) return null

                            return (
                              <>
                                <button
                                  type="button"
                                  onClick={() =>
                                    setEditModalState({ isOpen: true, composition: comp })
                                  }
                                  className="p-2 rounded-lg bg-[#294C87]/10 hover:bg-[#294C87]/20 text-[#294C87] transition-colors"
                                  title="Editar Composição e Insumos"
                                >
                                  <Edit2 className="w-4 h-4" />
                                </button>

                                <button
                                  type="button"
                                  onClick={() => handleDeleteComposition(comp.id, comp.code)}
                                  className="p-2 rounded-lg bg-red-50 hover:bg-red-100 text-red-600 transition-colors"
                                  title="Excluir Composição"
                                >
                                  <Trash2 className="w-4 h-4" />
                                </button>
                              </>
                            )
                          })()}
                        </div>
                      </div>
                    </div>

                    {/* Resumo de Insumos da CPU */}
                    <div className="pt-2 border-t border-[#171A1F]/10">
                      <div className="flex items-center justify-between text-xs text-[#171A1F]/70 mb-2">
                        <span className="font-bold">
                          Insumos Vinculados ({comp.inputs?.length || 0})
                        </span>
                        <span className="text-[11px] text-[#171A1F]/50">
                          Calculado por coeficiente e custo unitário direto
                        </span>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
                        {comp.inputs?.slice(0, 6).map((inp) => (
                          <div
                            key={inp.id}
                            className="p-2 rounded-lg bg-[#F8F9FA] border border-[#171A1F]/5 text-[11px] flex items-center justify-between gap-2"
                          >
                            <div className="truncate flex-1">
                              <span className="font-mono text-[#294C87] font-bold mr-1">
                                {inp.code}
                              </span>
                              <span className="text-[#171A1F]/80 truncate">{inp.description}</span>
                            </div>
                            <span className="font-bold text-[#FF6B1F] whitespace-nowrap">
                              {inp.coefficient} {inp.unit}
                            </span>
                          </div>
                        ))}
                        {(comp.inputs?.length || 0) > 6 && (
                          <div className="p-2 rounded-lg bg-[#171A1F]/5 text-[11px] font-bold text-[#171A1F]/60 flex items-center justify-center">
                            + {(comp.inputs?.length || 0) - 6} outros insumos
                          </div>
                        )}
                      </div>
                    </div>
                  </div>
                )
              })}
            </div>
          )}
        </>
      )}

      {/* Modais */}
      <CompositionEditModal
        isOpen={editModalState.isOpen}
        onClose={() => setEditModalState({ isOpen: false, composition: null })}
        onSave={handleSaveComposition}
        initialComposition={editModalState.composition}
      />

      <ImportCompositionsModal
        isOpen={isImportModalOpen}
        onClose={() => setIsImportModalOpen(false)}
        onImportSuccess={handleImportSuccess}
      />

      <ImportSinapiTableModal
        isOpen={isSinapiImportModalOpen}
        onClose={() => setIsSinapiImportModalOpen(false)}
        onImportSuccess={handleSinapiTableImportSuccess}
      />

      <SyncSinapiApiModal
        isOpen={isSyncSinapiApiModalOpen}
        onClose={() => setIsSyncSinapiApiModalOpen(false)}
        onSyncSuccess={handleSinapiApiSyncSuccess}
        onCatalogCleaned={() => {
          const updated = getConsolidatedSinapiCatalog()
          setSinapiCatalog(updated)
          showToast('Itens de sincronização oficial removidos. Catálogo restaurado.')
        }}
      />
    </div>
  )
}
export default CompositionsLibraryPage
