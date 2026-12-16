'use client'

import { useState, useEffect, useMemo } from 'react'
import { Printer, X, Plus, Trash2, RotateCcw } from 'lucide-react'
import type { GerenciaStats, RestaurantInfo } from '@/lib/api'
import type { AdminUserProfile } from '@/lib/AdminContext'

interface CashExpenseItem {
  id: string
  concept: string
  amount: number
}

interface ArqueoCierreCajaModalProps {
  isOpen: boolean
  onClose: () => void
  restaurant: RestaurantInfo | null
  userProfile: AdminUserProfile | null
  stats: GerenciaStats | null
  periodLabel: string
}

function formatMoneyAR(amount: number): string {
  const safe = Number.isFinite(amount) ? amount : 0
  return new Intl.NumberFormat('es-AR', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2
  }).format(safe)
}

function formatDateTimeAR(date: Date): string {
  return date.toLocaleString('es-AR', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit'
  })
}

function toDatetimeLocalValue(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`
}

export default function ArqueoCierreCajaModal({
  isOpen,
  onClose,
  restaurant,
  userProfile,
  stats,
  periodLabel
}: ArqueoCierreCajaModalProps) {
  const storageKey = useMemo(() => {
    const todayKey = new Date().toISOString().slice(0, 10)
    return `comandapp_arqueo_z_${restaurant?.id || 'demo'}_${todayKey}`
  }, [restaurant?.id])

  const defaultOpeningDate = useMemo(() => {
    if (stats?.firstOrderAt) {
      const d = new Date(stats.firstOrderAt)
      if (!isNaN(d.getTime())) return d
    }
    const todayStart = new Date()
    todayStart.setHours(9, 0, 0, 0)
    return todayStart
  }, [stats?.firstOrderAt])

  const [closingAt, setClosingAt] = useState<Date>(() => new Date())
  const [openingInput, setOpeningInput] = useState<string>(() => toDatetimeLocalValue(defaultOpeningDate))
  const [cashierName, setCashierName] = useState<string>(() => userProfile?.full_name || 'Responsable de Caja')
  const [closingNumber, setClosingNumber] = useState<string>('0001-00000001')
  const [openingBalance, setOpeningBalance] = useState<string>('0')
  const [declaredCash, setDeclaredCash] = useState<string>('')
  const [expenses, setExpenses] = useState<CashExpenseItem[]>([])
  const [newExpenseConcept, setNewExpenseConcept] = useState('')
  const [newExpenseAmount, setNewExpenseAmount] = useState('')

  // Inicializar número de cierre y estado persistido al abrir
  useEffect(() => {
    if (!isOpen) return
    const now = new Date()
    setClosingAt(now)
    setOpeningInput(toDatetimeLocalValue(defaultOpeningDate))
    if (userProfile?.full_name) {
      setCashierName(userProfile.full_name)
    }

    // Número de cierre correlativo basado en fecha (0001-YYMMDDNN)
    const seqBase = `${String(now.getFullYear()).slice(-2)}${String(now.getMonth() + 1).padStart(2, '0')}${String(now.getDate()).padStart(2, '0')}`
    const defaultNum = `0001-00${seqBase}`

    try {
      const savedRaw = window.localStorage.getItem(storageKey)
      if (savedRaw) {
        const parsed = JSON.parse(savedRaw)
        if (typeof parsed.openingBalance === 'string') setOpeningBalance(parsed.openingBalance)
        if (typeof parsed.declaredCash === 'string') setDeclaredCash(parsed.declaredCash)
        if (Array.isArray(parsed.expenses)) setExpenses(parsed.expenses)
        if (typeof parsed.cashierName === 'string' && parsed.cashierName.trim()) {
          setCashierName(parsed.cashierName)
        }
        if (typeof parsed.closingNumber === 'string' && parsed.closingNumber.trim()) {
          setClosingNumber(parsed.closingNumber)
        } else {
          setClosingNumber(defaultNum)
        }
      } else {
        setClosingNumber(defaultNum)
      }
    } catch {
      setClosingNumber(defaultNum)
    }
  }, [isOpen, storageKey, defaultOpeningDate, userProfile?.full_name])

  // Persistir ajustes del arqueo del día en localStorage
  useEffect(() => {
    if (!isOpen) return
    try {
      window.localStorage.setItem(
        storageKey,
        JSON.stringify({
          openingBalance,
          declaredCash,
          expenses,
          cashierName,
          closingNumber
        })
      )
    } catch {
      // Ignore storage quota errors
    }
  }, [isOpen, storageKey, openingBalance, declaredCash, expenses, cashierName, closingNumber])

  // Escape para cerrar
  useEffect(() => {
    if (!isOpen) return
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [isOpen, onClose])

  if (!isOpen) return null

  const openingNum = Math.max(0, Number(openingBalance) || 0)
  const cashSales = Number(stats?.cashSales || 0)
  const cashCount = Number(stats?.cashOrdersCount || 0)
  const transferSales = Number(stats?.transferSales || 0)
  const transferCount = Number(stats?.transferOrdersCount || 0)
  const mpSales = Number(stats?.mercadopagoSales || 0)
  const mpCount = Number(stats?.mercadopagoOrdersCount || 0)
  const cardOnlySales = Number(stats?.cardOnlySales || 0)
  const cardOnlyCount = Number(stats?.cardOnlyOrdersCount || 0)

  const totalSales = Number(stats?.totalSales || 0)
  const totalOrders = Number(stats?.totalOrders || 0)
  const averageTicket = Number(stats?.averageTicket || 0)
  const cancelledOrders = Number(stats?.cancelledOrders || 0)
  const cancelledSales = Number(stats?.cancelledSales || 0)

  const totalExpenses = expenses.reduce((sum, ex) => sum + (Number(ex.amount) || 0), 0)

  // Total esperado en caja física (efectivo): Saldo Inicial + Ventas en Efectivo - Egresos de Caja
  const expectedCashInDrawer = openingNum + cashSales - totalExpenses
  // Total general consolidado (todos los medios de pago + fondo inicial - egresos)
  const expectedSystemNet = openingNum + totalSales - totalExpenses

  const hasDeclaredInput = declaredCash.trim() !== ''
  const declaredCashNum = hasDeclaredInput ? Math.max(0, Number(declaredCash) || 0) : expectedCashInDrawer
  const cashDifference = declaredCashNum - expectedCashInDrawer

  const differenceStatus =
    Math.abs(cashDifference) < 0.01
      ? 'CAJA CUADRADA (SIN DIFERENCIA)'
      : cashDifference > 0
        ? 'SOBRANTE DE CAJA'
        : 'FALTANTE DE CAJA'

  const openingDisplayDate = (() => {
    const parsed = new Date(openingInput)
    return isNaN(parsed.getTime()) ? formatDateTimeAR(defaultOpeningDate) : formatDateTimeAR(parsed)
  })()

  const handleAddExpense = () => {
    const amt = Number(newExpenseAmount)
    if (!newExpenseConcept.trim() || !Number.isFinite(amt) || amt <= 0) return
    setExpenses((prev) => [
      ...prev,
      {
        id: `exp-${Date.now()}`,
        concept: newExpenseConcept.trim(),
        amount: amt
      }
    ])
    setNewExpenseConcept('')
    setNewExpenseAmount('')
  }

  const handleRemoveExpense = (id: string) => {
    setExpenses((prev) => prev.filter((e) => e.id !== id))
  }

  const handleResetInputs = () => {
    setOpeningBalance('0')
    setDeclaredCash('')
    setExpenses([])
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-6 bg-black/80 backdrop-blur-sm overflow-y-auto"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label="Arqueo y Cierre de Caja"
    >
      <div
        className="w-full max-w-3xl my-auto flex flex-col gap-3"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Barra superior de acciones (oculta al imprimir) */}
        <div className="no-print flex flex-wrap items-center justify-between gap-2 bg-neutral-900 border border-neutral-700 text-white px-4 py-2.5 rounded-xl shadow-xl">
          <div className="text-xs font-mono">
            <span className="font-bold">VISTA PREVIA DE COMPROBANTE Z</span>
            <span className="text-neutral-400 ml-2 hidden sm:inline">• Formato monocromático listo para imprimir (A4 / PDF)</span>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleResetInputs}
              className="px-2.5 py-1.5 rounded-lg border border-neutral-600 text-neutral-300 hover:text-white hover:bg-neutral-800 text-xs font-medium inline-flex items-center gap-1.5 transition-colors"
              title="Limpiar fondo inicial, egresos y monto declarado"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Limpiar</span>
            </button>
            <button
              type="button"
              onClick={() => window.print()}
              className="px-3.5 py-1.5 rounded-lg bg-white text-black hover:bg-neutral-200 text-xs font-bold inline-flex items-center gap-1.5 transition-colors shadow"
            >
              <Printer className="w-3.5 h-3.5" />
              <span>Imprimir / Guardar PDF</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 rounded-lg hover:bg-neutral-800 text-neutral-300 hover:text-white transition-colors"
              aria-label="Cerrar ventana"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* DOCUMENTO IMPRIMIBLE: ESTILO COMPROBANTE / FACTURA / CIERRE Z ARGENTINA */}
        <article className="print-z-document bg-white text-black font-mono border-2 border-black shadow-2xl max-h-[82vh] overflow-y-auto print:max-h-none print:overflow-visible">
          {/* ============================================================== */}
          {/* 1. ENCABEZADO FORMAL TIPO FACTURA / COMPROBANTE ARGENTINO      */}
          {/* ============================================================== */}
          <header className="relative border-b-2 border-black">
            {/* Letra central del comprobante ("Z") */}
            <div className="hidden sm:flex flex-col items-center justify-center absolute left-1/2 -translate-x-1/2 top-0 w-16 h-16 bg-white border-x-2 border-b-2 border-black z-10">
              <span className="text-3xl font-black leading-none tracking-tighter">Z</span>
              <span className="text-[7px] font-bold uppercase tracking-tight leading-tight text-center mt-0.5">
                CIERRE CAJA
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 divide-y sm:divide-y-0 sm:divide-x-2 divide-black">
              {/* Columna Izquierda: Emisor / Comercio */}
              <div className="p-5 sm:pr-11 space-y-1.5">
                <div className="flex items-center justify-between sm:block">
                  <p className="text-[10px] font-bold uppercase tracking-widest text-neutral-700">
                    COMPROBANTE DE CONTROL INTERNO
                  </p>
                  <span className="sm:hidden inline-block border-2 border-black px-2 py-0.5 text-sm font-black">
                    Z
                  </span>
                </div>
                <h2 className="text-lg sm:text-xl font-black uppercase tracking-tight leading-tight text-black">
                  {restaurant?.name || 'COMERCIO GASTRONÓMICO'}
                </h2>
                <div className="text-[11px] leading-snug text-neutral-900 space-y-0.5 pt-1">
                  {restaurant?.address && (
                    <p>
                      <span className="font-bold">Domicilio:</span> {restaurant.address}
                    </p>
                  )}
                  {restaurant?.phone && (
                    <p>
                      <span className="font-bold">Teléfono:</span> {restaurant.phone}
                    </p>
                  )}
                  <p>
                    <span className="font-bold">Sucursal / Web:</span>{' '}
                    {restaurant?.subdomain ? `${restaurant.subdomain}.comandapp.com` : 'Punto de Venta Principal'}
                  </p>
                  <p>
                    <span className="font-bold">Período Auditado:</span> {periodLabel}
                  </p>
                </div>
              </div>

              {/* Columna Derecha: Datos del Cierre Z */}
              <div className="p-5 sm:pl-11 space-y-1.5">
                <p className="text-sm sm:text-base font-black uppercase tracking-tight">
                  ARQUEO Y CIERRE DE CAJA
                </p>
                <p className="text-[9px] uppercase tracking-wider text-neutral-700 border-b border-dashed border-black pb-1.5">
                  DOCUMENTO NO VÁLIDO COMO FACTURA FISCAL
                </p>

                <div className="text-[11px] space-y-1 pt-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-bold">N° DE CIERRE:</span>
                    <input
                      type="text"
                      value={closingNumber}
                      onChange={(e) => setClosingNumber(e.target.value)}
                      className="text-right font-bold bg-neutral-100 border border-neutral-400 px-1.5 py-0.5 text-[11px] text-black w-36 focus:outline-none focus:border-black"
                      aria-label="Número de cierre"
                    />
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-bold">APERTURA:</span>
                    <span className="hidden print:inline font-medium">{openingDisplayDate} hs</span>
                    <input
                      type="datetime-local"
                      value={openingInput}
                      onChange={(e) => setOpeningInput(e.target.value)}
                      className="no-print text-right bg-neutral-100 border border-neutral-400 px-1.5 py-0.5 text-[10px] text-black focus:outline-none focus:border-black"
                      aria-label="Fecha y hora de apertura"
                    />
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-bold">CIERRE:</span>
                    <span className="font-semibold">{formatDateTimeAR(closingAt)} hs</span>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-bold">RESPONSABLE / CAJERO:</span>
                    <input
                      type="text"
                      value={cashierName}
                      onChange={(e) => setCashierName(e.target.value)}
                      className="text-right font-semibold bg-neutral-100 border border-neutral-400 px-1.5 py-0.5 text-[11px] text-black w-40 focus:outline-none focus:border-black"
                      aria-label="Nombre del responsable o cajero"
                    />
                  </div>
                </div>
              </div>
            </div>
          </header>

          {/* ============================================================== */}
          {/* 2. PANEL RÁPIDO DE CARGA DE ARQUEO (SOLO EN PANTALLA)          */}
          {/* ============================================================== */}
          <section className="no-print bg-neutral-100 border-b border-black px-5 py-3.5 space-y-3">
            <p className="text-[10px] font-bold uppercase tracking-wider text-neutral-800">
              Datos del Arqueo Físico (editables antes de imprimir)
            </p>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
              <label className="flex flex-col gap-1">
                <span className="text-[10px] font-bold uppercase text-neutral-700">
                  Saldo Inicial / Fondo de Caja ($)
                </span>
                <input
                  type="number"
                  min="0"
                  step="100"
                  value={openingBalance}
                  onChange={(e) => setOpeningBalance(e.target.value)}
                  className="bg-white border border-black px-2.5 py-1.5 text-xs font-bold text-black focus:outline-none tabular-nums"
                  placeholder="0.00"
                />
              </label>

              <label className="flex flex-col gap-1">
                <span className="text-[10px] font-bold uppercase text-neutral-700">
                  Efectivo Físico Declarado en Caja ($)
                </span>
                <input
                  type="number"
                  min="0"
                  step="100"
                  value={declaredCash}
                  onChange={(e) => setDeclaredCash(e.target.value)}
                  placeholder={String(expectedCashInDrawer)}
                  className="bg-white border-2 border-black px-2.5 py-1.5 text-xs font-black text-black focus:outline-none tabular-nums"
                />
              </label>
            </div>

            {/* Carga de Egresos / Gastos de Caja */}
            <div className="pt-2 border-t border-dashed border-neutral-400">
              <p className="text-[10px] font-bold uppercase text-neutral-700 mb-1.5">
                Registrar Egreso / Gasto o Retiro de Caja (-)
              </p>
              <div className="flex flex-col sm:flex-row gap-2">
                <input
                  type="text"
                  value={newExpenseConcept}
                  onChange={(e) => setNewExpenseConcept(e.target.value)}
                  placeholder="Concepto (ej: Compra hielo, pago proveedor, retiro parcial)"
                  className="flex-1 bg-white border border-neutral-500 px-2.5 py-1.5 text-xs text-black focus:outline-none focus:border-black"
                />
                <input
                  type="number"
                  min="0"
                  step="100"
                  value={newExpenseAmount}
                  onChange={(e) => setNewExpenseAmount(e.target.value)}
                  placeholder="Monto $"
                  className="w-full sm:w-32 bg-white border border-neutral-500 px-2.5 py-1.5 text-xs font-bold text-black focus:outline-none focus:border-black tabular-nums"
                />
                <button
                  type="button"
                  onClick={handleAddExpense}
                  className="px-3 py-1.5 bg-black text-white hover:bg-neutral-800 text-xs font-bold inline-flex items-center justify-center gap-1 transition-colors shrink-0"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Agregar</span>
                </button>
              </div>
            </div>
          </section>

          {/* ============================================================== */}
          {/* 3. TABLA DETALLADA DE MOVIMIENTOS DE CAJA                      */}
          {/* ============================================================== */}
          <section className="p-5 space-y-5">
            <div>
              <div className="flex items-center justify-between mb-2">
                <h3 className="text-xs font-black uppercase tracking-wider">
                  I. DETALLE DE MOVIMIENTOS Y MEDIOS DE PAGO
                </h3>
                <span className="text-[10px] uppercase text-neutral-700">
                  MONEDA: PESOS ARGENTINOS (ARS $)
                </span>
              </div>

              <table className="w-full text-xs border-collapse border border-black">
                <thead>
                  <tr className="bg-neutral-200 border-b-2 border-black text-[10px] uppercase">
                    <th className="py-2 px-3 text-left font-black border-r border-black">
                      Concepto / Medio de Pago
                    </th>
                    <th className="py-2 px-3 text-center font-black border-r border-black w-20">
                      Cant.
                    </th>
                    <th className="py-2 px-3 text-right font-black w-36">
                      Importe ($)
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-neutral-400 tabular-nums">
                  {/* Saldo Inicial */}
                  <tr className="bg-neutral-50">
                    <td className="py-2 px-3 font-bold border-r border-black">
                      (+) SALDO INICIAL / FONDO DE CAJA
                    </td>
                    <td className="py-2 px-3 text-center border-r border-black">—</td>
                    <td className="py-2 px-3 text-right font-bold">
                      $ {formatMoneyAR(openingNum)}
                    </td>
                  </tr>

                  {/* Ventas en Efectivo */}
                  <tr>
                    <td className="py-2 px-3 border-r border-black">
                      (+) Ventas en Efectivo (Caja Física)
                    </td>
                    <td className="py-2 px-3 text-center border-r border-black">{cashCount}</td>
                    <td className="py-2 px-3 text-right font-semibold">
                      $ {formatMoneyAR(cashSales)}
                    </td>
                  </tr>

                  {/* Ventas por Transferencia */}
                  <tr>
                    <td className="py-2 px-3 border-r border-black">
                      (+) Ventas por Transferencia Bancaria
                    </td>
                    <td className="py-2 px-3 text-center border-r border-black">{transferCount}</td>
                    <td className="py-2 px-3 text-right font-semibold">
                      $ {formatMoneyAR(transferSales)}
                    </td>
                  </tr>

                  {/* Ventas por Mercado Pago / QR */}
                  <tr>
                    <td className="py-2 px-3 border-r border-black">
                      (+) Ventas por Mercado Pago / QR
                    </td>
                    <td className="py-2 px-3 text-center border-r border-black">{mpCount}</td>
                    <td className="py-2 px-3 text-right font-semibold">
                      $ {formatMoneyAR(mpSales)}
                    </td>
                  </tr>

                  {/* Ventas con Tarjetas */}
                  <tr>
                    <td className="py-2 px-3 border-r border-black">
                      (+) Ventas con Tarjetas (Débito / Crédito)
                    </td>
                    <td className="py-2 px-3 text-center border-r border-black">{cardOnlyCount}</td>
                    <td className="py-2 px-3 text-right font-semibold">
                      $ {formatMoneyAR(cardOnlySales)}
                    </td>
                  </tr>

                  {/* Subtotal Ventas */}
                  <tr className="bg-neutral-100 border-t border-black">
                    <td className="py-2 px-3 font-bold uppercase border-r border-black">
                      SUBTOTAL VENTAS DEL PERÍODO (NETO)
                    </td>
                    <td className="py-2 px-3 text-center font-bold border-r border-black">
                      {totalOrders}
                    </td>
                    <td className="py-2 px-3 text-right font-black">
                      $ {formatMoneyAR(totalSales)}
                    </td>
                  </tr>

                  {/* Egresos / Gastos de Caja */}
                  {expenses.length === 0 ? (
                    <tr>
                      <td className="py-2 px-3 border-r border-black text-neutral-700">
                        (-) Egresos / Gastos y Retiros de Caja
                      </td>
                      <td className="py-2 px-3 text-center border-r border-black">0</td>
                      <td className="py-2 px-3 text-right font-semibold">- $ 0,00</td>
                    </tr>
                  ) : (
                    <>
                      {expenses.map((ex) => (
                        <tr key={ex.id}>
                          <td className="py-1.5 px-3 border-r border-black">
                            <div className="flex items-center justify-between gap-2">
                              <span>(-) Egreso: {ex.concept}</span>
                              <button
                                type="button"
                                onClick={() => handleRemoveExpense(ex.id)}
                                className="no-print text-neutral-500 hover:text-black p-0.5"
                                title="Eliminar egreso"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </td>
                          <td className="py-1.5 px-3 text-center border-r border-black">1</td>
                          <td className="py-1.5 px-3 text-right font-semibold">
                            - $ {formatMoneyAR(ex.amount)}
                          </td>
                        </tr>
                      ))}
                      <tr className="bg-neutral-50">
                        <td className="py-2 px-3 font-bold uppercase border-r border-black">
                          TOTAL EGRESOS / GASTOS DE CAJA
                        </td>
                        <td className="py-2 px-3 text-center font-bold border-r border-black">
                          {expenses.length}
                        </td>
                        <td className="py-2 px-3 text-right font-black">
                          - $ {formatMoneyAR(totalExpenses)}
                        </td>
                      </tr>
                    </>
                  )}
                </tbody>
              </table>

              {/* Métricas operativas complementarias */}
              <div className="grid grid-cols-3 border-x border-b border-black text-[10px] divide-x divide-black bg-neutral-50">
                <div className="p-2 text-center">
                  <span className="block uppercase text-neutral-600">Comandas Válidas</span>
                  <strong className="text-xs font-black">{totalOrders}</strong>
                </div>
                <div className="p-2 text-center">
                  <span className="block uppercase text-neutral-600">Ticket Promedio</span>
                  <strong className="text-xs font-black tabular-nums">$ {formatMoneyAR(averageTicket)}</strong>
                </div>
                <div className="p-2 text-center">
                  <span className="block uppercase text-neutral-600">Anuladas / Canceladas</span>
                  <strong className="text-xs font-black tabular-nums">
                    {cancelledOrders} ($ {formatMoneyAR(cancelledSales)})
                  </strong>
                </div>
              </div>
            </div>

            {/* ============================================================ */}
            {/* 4. RESUMEN FINAL DE CONCILIACIÓN Y DIFERENCIA DE CAJA        */}
            {/* ============================================================ */}
            <div>
              <h3 className="text-xs font-black uppercase tracking-wider mb-2">
                II. RESUMEN FINAL Y CONCILIACIÓN DE CAJA (EFECTIVO)
              </h3>

              <div className="border-2 border-black divide-y divide-black tabular-nums">
                <div className="flex items-center justify-between px-4 py-2.5 text-xs">
                  <span className="font-bold uppercase">
                    TOTAL GENERAL CONSOLIDADO (SISTEMA TODOS LOS MEDIOS + FONDO - EGRESOS)
                  </span>
                  <span className="font-black text-sm">$ {formatMoneyAR(expectedSystemNet)}</span>
                </div>

                <div className="flex items-center justify-between px-4 py-2.5 text-xs bg-neutral-50">
                  <div>
                    <span className="font-bold uppercase block">
                      TOTAL ESPERADO EN SISTEMA (CAJA EFECTIVO)
                    </span>
                    <span className="text-[10px] text-neutral-700">
                      Fondo Inicial ($ {formatMoneyAR(openingNum)}) + Ventas Efectivo ($ {formatMoneyAR(cashSales)}) − Egresos ($ {formatMoneyAR(totalExpenses)})
                    </span>
                  </div>
                  <span className="font-black text-base">$ {formatMoneyAR(expectedCashInDrawer)}</span>
                </div>

                <div className="flex items-center justify-between px-4 py-2.5 text-xs">
                  <span className="font-bold uppercase">
                    TOTAL DECLARADO FÍSICO (CONTEO REAL DE CAJA)
                  </span>
                  <span className="font-black text-base">$ {formatMoneyAR(declaredCashNum)}</span>
                </div>

                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 px-4 py-3 bg-neutral-200 border-t-2 border-black">
                  <div>
                    <span className="text-xs font-black uppercase tracking-wider block">
                      DIFERENCIA DE CAJA
                    </span>
                    <span className="inline-block mt-0.5 px-2 py-0.5 border border-black bg-white text-[10px] font-black uppercase tracking-wide">
                      {differenceStatus}
                    </span>
                  </div>
                  <span className="text-xl font-black tracking-tight">
                    {cashDifference > 0 ? '+ ' : cashDifference < 0 ? '- ' : ''}${' '}
                    {formatMoneyAR(Math.abs(cashDifference))}
                  </span>
                </div>
              </div>
            </div>

            {/* ============================================================ */}
            {/* 5. PIE CON FIRMA, ACLARACIÓN Y AUDITORÍA                     */}
            {/* ============================================================ */}
            <footer className="pt-8">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-10 pt-4">
                <div className="text-center">
                  <div className="border-t border-black pt-1.5 text-[11px] font-bold uppercase">
                    Firma del Responsable / Cajero
                  </div>
                  <p className="text-[10px] text-neutral-700 mt-1">
                    Aclaración: {cashierName || '____________________________'}
                  </p>
                  <p className="text-[10px] text-neutral-700 mt-0.5">
                    DNI N°: ___________________________
                  </p>
                </div>

                <div className="text-center">
                  <div className="border-t border-black pt-1.5 text-[11px] font-bold uppercase">
                    Control y Conformidad Gerencia
                  </div>
                  <p className="text-[10px] text-neutral-700 mt-1">
                    Aclaración: ___________________________
                  </p>
                  <p className="text-[10px] text-neutral-700 mt-0.5">
                    Fecha / Hora: ____/____/______  ____:____ hs
                  </p>
                </div>
              </div>

              <div className="mt-6 pt-3 border-t border-dashed border-black flex flex-col sm:flex-row items-center justify-between gap-1 text-[9px] text-neutral-700">
                <span>
                  Comprobante Interno de Arqueo Z • {restaurant?.name || 'ComandApp'} • N° {closingNumber}
                </span>
                <span>
                  Emitido: {formatDateTimeAR(closingAt)} hs • Respaldado en base de datos
                </span>
              </div>
            </footer>
          </section>
        </article>
      </div>
    </div>
  )
}
