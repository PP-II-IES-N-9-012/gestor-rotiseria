'use client'

import { useState, useEffect, useRef, useCallback, useMemo } from 'react'
import {
  TrendingUp,
  DollarSign,
  ShoppingBag,
  AlertCircle,
  Loader2,
  Calendar,
  Clock,
  CreditCard,
  Banknote,
  Truck,
  Store,
  Receipt,
  Search,
  Eye,
  X,
  CheckCircle2,
  Award,
  ArrowRight,
  RefreshCw,
  BellRing,
  ChevronLeft,
  ChevronRight,
  ChevronsLeft,
  ChevronsRight,
  Download,
  FileSpreadsheet,
  Smartphone,
  ArrowLeftRight,
  UtensilsCrossed
} from 'lucide-react'
import {
  getGerenciaStats,
  getCriticalInventory,
  refillInventory,
  invalidateCache,
  getPaginatedOrders,
  getOrdersForBackupExport,
  updateOrderStatus,
  resolvePeriodDateRange,
  type GerenciaStats,
  type TimePeriod,
  type DateRangeFilter,
  type OrderStatus
} from '@/lib/api'
import {
  downloadOrdersBackupCsv,
  downloadOrdersBackupExcel,
  formatPaymentMethodLabel
} from '@/lib/exportOrders'
import { subscribeToStoreRealtime } from '@/lib/realtime'
import { useAdminNavHref, useAdminRestaurant, useAdminUserProfile } from '@/lib/AdminContext'
import ArqueoCierreCajaModal from './components/ArqueoCierreCajaModal'
import Link from 'next/link'

const MONTH_OPTIONS = [
  { value: 0, label: 'Enero' },
  { value: 1, label: 'Febrero' },
  { value: 2, label: 'Marzo' },
  { value: 3, label: 'Abril' },
  { value: 4, label: 'Mayo' },
  { value: 5, label: 'Junio' },
  { value: 6, label: 'Julio' },
  { value: 7, label: 'Agosto' },
  { value: 8, label: 'Septiembre' },
  { value: 9, label: 'Octubre' },
  { value: 10, label: 'Noviembre' },
  { value: 11, label: 'Diciembre' }
]

const STATUS_TRANSITIONS: { value: OrderStatus; label: string }[] = [
  { value: 'pending', label: 'Pendiente' },
  { value: 'preparing', label: 'En Preparación' },
  { value: 'ready', label: 'Listo' },
  { value: 'delivering', label: 'En Camino' },
  { value: 'completed', label: 'Entregado' },
  { value: 'cancelled', label: 'Cancelado' }
]

function toInputDateValue(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
}

export default function AdminDashboard() {
  const restaurant = useAdminRestaurant()
  const userProfile = useAdminUserProfile()
  const adminHref = useAdminNavHref()
  const restaurantId = restaurant?.id
  const primaryColor = restaurant?.primary_color || '#e59324'

  const now = useMemo(() => new Date(), [])
  const currentYear = now.getFullYear()
  const yearOptions = useMemo(
    () => Array.from({ length: 5 }, (_, i) => currentYear - i),
    [currentYear]
  )

  // Período y filtros de fecha
  const [period, setPeriod] = useState<TimePeriod>('today')
  const [selectedMonth, setSelectedMonth] = useState<number>(now.getMonth())
  const [selectedYear, setSelectedYear] = useState<number>(currentYear)
  const [customFrom, setCustomFrom] = useState<string>(() => {
    const start = new Date(now.getFullYear(), now.getMonth(), 1)
    return toInputDateValue(start)
  })
  const [customTo, setCustomTo] = useState<string>(() => toInputDateValue(now))

  const activeDateRange = useMemo<DateRangeFilter | undefined>(() => {
    if (period === 'month') {
      return { month: selectedMonth, year: selectedYear }
    }
    if (period === 'custom') {
      return {
        startDate: customFrom ? new Date(`${customFrom}T00:00:00`) : null,
        endDate: customTo ? new Date(`${customTo}T23:59:59`) : null
      }
    }
    return undefined
  }, [period, selectedMonth, selectedYear, customFrom, customTo])

  const resolvedPeriodMeta = useMemo(
    () => resolvePeriodDateRange(period, activeDateRange),
    [period, activeDateRange]
  )

  // KPIs & Inventario
  const [stats, setStats] = useState<GerenciaStats | null>(null)
  const [inventory, setInventory] = useState<any[]>([])
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [refillLoadingId, setRefillLoadingId] = useState<string | null>(null)
  const [toastMsg, setToastMsg] = useState<{ type: 'success' | 'error'; text: string } | null>(null)

  // Histórico Paginado del lado del servidor
  const [pagedOrders, setPagedOrders] = useState<any[]>([])
  const [totalOrdersCount, setTotalOrdersCount] = useState(0)
  const [currentPage, setCurrentPage] = useState(1)
  const [pageSize, setPageSize] = useState(20)
  const [totalPages, setTotalPages] = useState(1)
  const [tableLoading, setTableLoading] = useState(false)

  // Filtros de tabla (con debounce para búsqueda)
  const [orderSearch, setOrderSearch] = useState('')
  const [debouncedSearch, setDebouncedSearch] = useState('')
  const [statusFilter, setStatusFilter] = useState('all')
  const [paymentFilter, setPaymentFilter] = useState('all')

  // Exportación de Backup
  const [exportingFormat, setExportingFormat] = useState<'csv' | 'xls' | null>(null)

  // Live WebSocket state & notifications
  const [wsConnected, setWsConnected] = useState(false)
  const [liveOrderToast, setLiveOrderToast] = useState<string | null>(null)
  const [recentLiveOrderId, setRecentLiveOrderId] = useState<string | null>(null)

  // Modales
  const [selectedOrder, setSelectedOrder] = useState<any | null>(null)
  const [updatingOrderStatus, setUpdatingOrderStatus] = useState(false)
  const [isZReportOpen, setIsZReportOpen] = useState(false)

  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const showToast = useCallback((type: 'success' | 'error', text: string) => {
    setToastMsg({ type, text })
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current)
    toastTimerRef.current = setTimeout(() => setToastMsg(null), 4000)
  }, [])

  useEffect(() => {
    return () => {
      if (toastTimerRef.current) clearTimeout(toastTimerRef.current)
    }
  }, [])

  // Debounce en búsqueda para no saturar consultas server-side
  useEffect(() => {
    const t = setTimeout(() => {
      setDebouncedSearch(orderSearch.trim())
    }, 300)
    return () => clearTimeout(t)
  }, [orderSearch])

  // Reiniciar a página 1 al cambiar período, rango o filtros
  useEffect(() => {
    setCurrentPage(1)
  }, [period, selectedMonth, selectedYear, customFrom, customTo, debouncedSearch, statusFilter, paymentFilter, pageSize])

  // Refs para callbacks persistentes del WebSocket
  const latestQueryRef = useRef({
    restaurantId,
    period,
    activeDateRange,
    currentPage,
    pageSize,
    debouncedSearch,
    statusFilter,
    paymentFilter
  })

  useEffect(() => {
    latestQueryRef.current = {
      restaurantId,
      period,
      activeDateRange,
      currentPage,
      pageSize,
      debouncedSearch,
      statusFilter,
      paymentFilter
    }
  }, [restaurantId, period, activeDateRange, currentPage, pageSize, debouncedSearch, statusFilter, paymentFilter])

  const loadKpisAndInventory = useCallback(async (showRefreshing = false, bustCache = false) => {
    try {
      if (bustCache) {
        invalidateCache('orders')
        invalidateCache('today_orders')
        invalidateCache('orders_period')
        invalidateCache('critical_inventory')
        invalidateCache('all_inventory')
      }

      if (showRefreshing) setRefreshing(true)
      else setLoading(true)

      const { restaurantId: activeRestId, period: activePeriod, activeDateRange: range } =
        latestQueryRef.current

      const [statsData, inventoryData] = await Promise.all([
        getGerenciaStats(activeRestId, activePeriod, range),
        getCriticalInventory(activeRestId)
      ])
      setStats(statsData)
      setInventory(inventoryData || [])
    } catch (error) {
      console.error('Error loading gerencia KPIs:', error)
    } finally {
      setLoading(false)
      setRefreshing(false)
    }
  }, [])

  const loadPaginatedHistory = useCallback(async (silent = false) => {
    try {
      if (!silent) setTableLoading(true)
      const q = latestQueryRef.current
      const res = await getPaginatedOrders({
        restaurantId: q.restaurantId,
        period: q.period,
        dateRange: q.activeDateRange,
        page: q.currentPage,
        pageSize: q.pageSize,
        search: q.debouncedSearch,
        status: q.statusFilter,
        paymentMethod: q.paymentFilter
      })
      setPagedOrders(res.orders)
      setTotalOrdersCount(res.totalCount)
      setTotalPages(res.totalPages)

      // Mantener sincronizada la comanda abierta en el modal si cambió su estado
      setSelectedOrder((prev: any | null) => {
        if (!prev) return null
        const updated = res.orders.find((o: any) => o.id === prev.id)
        return updated || prev
      })
    } catch (error) {
      console.error('Error loading paginated orders:', error)
    } finally {
      setTableLoading(false)
    }
  }, [])

  // Cargar KPIs al cambiar restaurante, período o rango de fechas
  useEffect(() => {
    void loadKpisAndInventory(false, false)
  }, [restaurantId, period, selectedMonth, selectedYear, customFrom, customTo, loadKpisAndInventory])

  // Cargar tabla paginada al cambiar página o filtros
  useEffect(() => {
    void loadPaginatedHistory(false)
  }, [
    restaurantId,
    period,
    selectedMonth,
    selectedYear,
    customFrom,
    customTo,
    currentPage,
    pageSize,
    debouncedSearch,
    statusFilter,
    paymentFilter,
    loadPaginatedHistory
  ])

  // Suscripción en tiempo real mediante WebSockets
  useEffect(() => {
    let trailingTimer: ReturnType<typeof setTimeout> | null = null
    let toastTimer: ReturnType<typeof setTimeout> | null = null
    let highlightTimer: ReturnType<typeof setTimeout> | null = null

    const unsubscribe = subscribeToStoreRealtime(
      restaurantId,
      (evt) => {
        void loadKpisAndInventory(true, true)
        void loadPaginatedHistory(true)

        if (trailingTimer) clearTimeout(trailingTimer)
        trailingTimer = setTimeout(() => {
          void loadKpisAndInventory(true, true)
          void loadPaginatedHistory(true)
        }, 450)

        if (evt.type === 'new_order') {
          const code = evt.orderId ? `#${evt.orderId.slice(0, 6).toUpperCase()}` : ''
          const client = evt.guestName ? ` • ${evt.guestName}` : ''
          const amount =
            evt.totalAmount && evt.totalAmount > 0
              ? ` ($${Number(evt.totalAmount).toLocaleString('es-AR')})`
              : ''
          setLiveOrderToast(`¡Nuevo pedido en vivo! ${code}${client}${amount}`)

          if (toastTimer) clearTimeout(toastTimer)
          toastTimer = setTimeout(() => setLiveOrderToast(null), 5000)

          if (evt.orderId) {
            setRecentLiveOrderId(evt.orderId)
            if (highlightTimer) clearTimeout(highlightTimer)
            highlightTimer = setTimeout(() => setRecentLiveOrderId(null), 8000)
          }
        }
      },
      (connected) => {
        setWsConnected(connected)
      }
    )

    return () => {
      unsubscribe()
      if (trailingTimer) clearTimeout(trailingTimer)
      if (toastTimer) clearTimeout(toastTimer)
      if (highlightTimer) clearTimeout(highlightTimer)
    }
  }, [restaurantId, loadKpisAndInventory, loadPaginatedHistory])

  const handleRefill = async (itemId: string, itemName: string) => {
    try {
      setRefillLoadingId(itemId)
      await refillInventory(itemId, 10, restaurantId)
      showToast('success', `+10 unidades cargadas a ${itemName}`)
      void loadKpisAndInventory(true, true)
    } catch (error) {
      console.error('Error refilling inventory:', error)
      showToast('error', 'No se pudo recargar el insumo. Intentá nuevamente.')
    } finally {
      setRefillLoadingId(null)
    }
  }

  const handleManualStatusUpdate = async (orderId: string, nextStatus: OrderStatus) => {
    try {
      setUpdatingOrderStatus(true)
      await updateOrderStatus(orderId, nextStatus, restaurantId)
      setSelectedOrder((prev: any | null) => (prev && prev.id === orderId ? { ...prev, status: nextStatus } : prev))
      setPagedOrders((prev) => prev.map((o) => (o.id === orderId ? { ...o, status: nextStatus } : o)))
      showToast('success', `Estado de comanda #${orderId.slice(0, 6).toUpperCase()} actualizado en vivo.`)
      void loadKpisAndInventory(true, true)
    } catch (err) {
      console.error('Error updating status from gerencia:', err)
      showToast('error', 'No se pudo actualizar el estado del pedido.')
    } finally {
      setUpdatingOrderStatus(false)
    }
  }

  const handleExportBackup = async (format: 'csv' | 'xls') => {
    try {
      setExportingFormat(format)
      const ordersToExport = await getOrdersForBackupExport({
        restaurantId,
        period,
        dateRange: activeDateRange,
        search: debouncedSearch,
        status: statusFilter,
        paymentMethod: paymentFilter
      })

      if (ordersToExport.length === 0) {
        showToast('error', 'No hay pedidos en el período seleccionado para exportar.')
        return
      }

      const storeName = restaurant?.name || 'ComandApp'
      const tag = resolvedPeriodMeta.exportTag

      if (format === 'csv') {
        downloadOrdersBackupCsv(ordersToExport, storeName, tag)
      } else {
        downloadOrdersBackupExcel(ordersToExport, storeName, tag)
      }

      showToast(
        'success',
        `Backup descargado (${ordersToExport.length} pedido${ordersToExport.length === 1 ? '' : 's'} en formato ${format.toUpperCase()}). Los registros siguen intactos en la base de datos.`
      )
    } catch (err) {
      console.error('Error exporting orders backup:', err)
      showToast('error', 'Hubo un problema al generar el archivo de respaldo.')
    } finally {
      setExportingFormat(null)
    }
  }

  // KPIs
  const totalSales = stats?.totalSales || 0
  const totalOrders = stats?.totalOrders || 0
  const averageTicket = stats?.averageTicket || 0
  const criticalCount = inventory.length

  const kpis = [
    {
      name:
        period === 'today'
          ? 'Ventas de Hoy'
          : period === 'week'
            ? 'Ventas de la Semana'
            : period === 'month'
              ? `Ventas ${MONTH_OPTIONS[selectedMonth]?.label}`
              : period === 'custom'
                ? 'Ventas del Rango'
                : 'Ventas Históricas',
      value: `$${totalSales.toLocaleString('es-AR')}`,
      icon: DollarSign,
      trend: period === 'today' ? 'Jornada activa' : resolvedPeriodMeta.label,
      color: 'text-emerald-400',
      bg: 'bg-emerald-400/10'
    },
    {
      name: 'Comandas / Pedidos',
      value: totalOrders.toString(),
      icon: ShoppingBag,
      trend: stats
        ? `${stats.completedOrders} completados${stats.cancelledOrders > 0 ? ` • ${stats.cancelledOrders} canc.` : ''}`
        : 'En proceso',
      color: 'text-blue-400',
      bg: 'bg-blue-400/10'
    },
    {
      name: 'Ticket Promedio',
      value: `$${averageTicket.toLocaleString('es-AR')}`,
      icon: TrendingUp,
      trend: totalOrders > 0 ? 'Por comanda válida' : 'Sin órdenes',
      color: 'text-purple-400',
      bg: 'bg-purple-400/10'
    },
    {
      name: 'Insumos Críticos',
      value: criticalCount.toString(),
      icon: AlertCircle,
      trend: criticalCount > 0 ? 'Reponer stock' : 'Stock óptimo',
      color: criticalCount > 0 ? 'text-rose-400' : 'text-emerald-400',
      bg: criticalCount > 0 ? 'bg-rose-400/10' : 'bg-emerald-400/10'
    }
  ]

  const maxSales = Math.max(...(stats?.chartData?.map((d) => d.sales) || [1]), 1)

  const todayFormatted = new Intl.DateTimeFormat('es-AR', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric'
  }).format(new Date())

  // Rango visual de paginación
  const showingFrom = totalOrdersCount === 0 ? 0 : (currentPage - 1) * pageSize + 1
  const showingTo = Math.min(totalOrdersCount, currentPage * pageSize)

  const visiblePageNumbers = useMemo(() => {
    const pages: number[] = []
    const maxButtons = 5
    let start = Math.max(1, currentPage - Math.floor(maxButtons / 2))
    const end = Math.min(totalPages, start + maxButtons - 1)
    start = Math.max(1, end - maxButtons + 1)
    for (let p = start; p <= end; p++) pages.push(p)
    return pages
  }, [currentPage, totalPages])

  const paymentBreakdownRows = [
    {
      label: 'Efectivo',
      icon: Banknote,
      amount: stats?.cashSales || 0,
      count: stats?.cashOrdersCount || 0,
      textClass: 'text-emerald-400',
      barClass: 'bg-emerald-500'
    },
    {
      label: 'Transferencia',
      icon: ArrowLeftRight,
      amount: stats?.transferSales || 0,
      count: stats?.transferOrdersCount || 0,
      textClass: 'text-cyan-400',
      barClass: 'bg-cyan-500'
    },
    {
      label: 'Mercado Pago / QR',
      icon: Smartphone,
      amount: stats?.mercadopagoSales || 0,
      count: stats?.mercadopagoOrdersCount || 0,
      textClass: 'text-sky-400',
      barClass: 'bg-sky-500'
    },
    {
      label: 'Tarjeta',
      icon: CreditCard,
      amount: stats?.cardOnlySales || 0,
      count: stats?.cardOnlyOrdersCount || 0,
      textClass: 'text-indigo-400',
      barClass: 'bg-indigo-500'
    }
  ]

  return (
    <div className="max-w-7xl mx-auto space-y-8 print:p-0">
      {/* Toast Notifications */}
      <div className="fixed top-6 right-6 z-50 flex flex-col gap-2.5 no-print max-w-sm">
        {liveOrderToast && (
          <div
            className="bg-[#1b1410]/95 backdrop-blur-md border px-4 py-3.5 rounded-2xl shadow-2xl flex items-center gap-3 animate-in fade-in slide-in-from-top-4 text-white"
            style={{ borderColor: `${primaryColor}80` }}
          >
            <div
              className="p-2 rounded-xl text-[#151210] shrink-0"
              style={{ backgroundColor: primaryColor }}
            >
              <BellRing className="w-4 h-4 animate-bounce" />
            </div>
            <div className="text-left">
              <p className="text-[11px] uppercase tracking-wider font-bold" style={{ color: primaryColor }}>
                Actualización en Tiempo Real
              </p>
              <p className="text-xs sm:text-sm font-semibold text-white">{liveOrderToast}</p>
            </div>
            <button
              onClick={() => setLiveOrderToast(null)}
              className="p-1 rounded-lg hover:bg-white/10 text-[color:var(--store-text-muted)] hover:text-white ml-1"
              aria-label="Cerrar notificación"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        {toastMsg && (
          <div
            className={`px-4 py-3 rounded-2xl shadow-2xl border flex items-center gap-2.5 animate-in fade-in slide-in-from-top-4 text-xs sm:text-sm font-medium ${
              toastMsg.type === 'success'
                ? 'bg-emerald-950/95 border-emerald-500/50 text-emerald-100'
                : 'bg-rose-950/95 border-rose-500/50 text-rose-100'
            }`}
          >
            {toastMsg.type === 'success' ? (
              <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
            ) : (
              <AlertCircle className="w-4 h-4 text-rose-400 shrink-0" />
            )}
            <span>{toastMsg.text}</span>
          </div>
        )}
      </div>

      {/* Header & Controls */}
      <div className="flex flex-col gap-4 border-b border-[color:var(--store-border)] pb-6 no-print">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div>
            <div className="flex flex-wrap items-center gap-2 mb-1">
              <span className="badge-rustic text-xs capitalize">
                <Calendar className="w-3.5 h-3.5" style={{ color: primaryColor }} />
                <span>{todayFormatted}</span>
              </span>
              <span
                className={`inline-flex items-center gap-1.5 text-xs px-2.5 py-0.5 rounded-full font-semibold border transition-colors ${
                  wsConnected
                    ? 'bg-emerald-500/20 text-emerald-400 border-emerald-500/30'
                    : 'bg-amber-500/15 text-amber-300 border-amber-500/30'
                }`}
                title={
                  wsConnected
                    ? 'Sincronización WebSocket activa en tiempo real'
                    : 'Conectando WebSocket en tiempo real...'
                }
              >
                <span
                  className={`w-2 h-2 rounded-full ${
                    wsConnected ? 'bg-emerald-400 animate-pulse' : 'bg-amber-400 animate-ping'
                  }`}
                />
                <span>{wsConnected ? 'En Vivo • WebSocket' : 'Sincronizando...'}</span>
              </span>
            </div>
            <h1 className="text-3xl font-bold font-rustic text-white">Dashboard Gerencial & KPIs</h1>
            <p className="text-xs text-[color:var(--store-text-muted)] mt-1">
              Control en tiempo real, Arqueo Z profesional e historial paginado con respaldo descargable.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            {/* Period Selector Tabs */}
            <div className="p-1 rounded-xl bg-[color:var(--store-subtle-bg)] border border-[color:var(--store-border)] flex flex-wrap items-center gap-1">
              {(
                [
                  { id: 'today', label: 'Hoy' },
                  { id: 'week', label: 'Semanal' },
                  { id: 'month', label: 'Mensual' },
                  { id: 'custom', label: 'Rango' },
                  { id: 'all', label: 'Histórico' }
                ] as { id: TimePeriod; label: string }[]
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setPeriod(tab.id)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-all ${
                    period === tab.id
                      ? 'text-white shadow-md'
                      : 'text-[color:var(--store-text-muted)] hover:text-white'
                  }`}
                  style={period === tab.id ? { backgroundColor: primaryColor } : undefined}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            {/* Arqueo de Caja / Z Report */}
            <button
              type="button"
              onClick={() => setIsZReportOpen(true)}
              className="flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold border transition-all text-white hover:brightness-110 shadow-md"
              style={{
                backgroundColor: 'var(--store-card-bg)',
                borderColor: `color-mix(in srgb, ${primaryColor} 45%, var(--store-border))`
              }}
            >
              <Receipt className="w-4 h-4" style={{ color: primaryColor }} />
              <span>Arqueo & Cierre Z</span>
            </button>

            {/* Refresh Button */}
            <button
              type="button"
              onClick={() => {
                void loadKpisAndInventory(true, true)
                void loadPaginatedHistory(false)
              }}
              disabled={refreshing}
              className="p-2 rounded-xl border border-[color:var(--store-border)] hover:bg-white/5 text-[color:var(--store-text-muted)] hover:text-white transition-colors"
              title="Actualizar datos"
            >
              <RefreshCw className={`w-4 h-4 ${refreshing ? 'animate-spin' : ''}`} />
            </button>
          </div>
        </div>

        {/* Barra contextual de Mes/Año o Rango de Fechas */}
        {(period === 'month' || period === 'custom') && (
          <div className="flex flex-wrap items-center justify-between gap-3 bg-[color:var(--store-subtle-bg)] border border-[color:var(--store-border)] rounded-2xl px-4 py-3 animate-in fade-in">
            {period === 'month' ? (
              <div className="flex flex-wrap items-center gap-2.5 text-xs">
                <span className="font-semibold text-[color:var(--store-text-muted)] flex items-center gap-1.5">
                  <Calendar className="w-3.5 h-3.5" style={{ color: primaryColor }} />
                  Período mensual:
                </span>
                <select
                  value={selectedMonth}
                  onChange={(e) => setSelectedMonth(Number(e.target.value))}
                  className="px-3 py-1.5 rounded-xl bg-[color:var(--store-card-bg)] border border-[color:var(--store-border)] text-white text-xs font-semibold focus:outline-none"
                >
                  {MONTH_OPTIONS.map((m) => (
                    <option key={m.value} value={m.value}>
                      {m.label}
                    </option>
                  ))}
                </select>
                <select
                  value={selectedYear}
                  onChange={(e) => setSelectedYear(Number(e.target.value))}
                  className="px-3 py-1.5 rounded-xl bg-[color:var(--store-card-bg)] border border-[color:var(--store-border)] text-white text-xs font-semibold focus:outline-none"
                >
                  {yearOptions.map((y) => (
                    <option key={y} value={y}>
                      {y}
                    </option>
                  ))}
                </select>
              </div>
            ) : (
              <div className="flex flex-wrap items-center gap-2.5 text-xs">
                <span className="font-semibold text-[color:var(--store-text-muted)] flex items-center gap-1.5">
                  <Calendar className="w-3.5 h-3.5" style={{ color: primaryColor }} />
                  Rango de fechas:
                </span>
                <label className="flex items-center gap-1.5 text-[color:var(--store-text-muted)]">
                  <span>Desde</span>
                  <input
                    type="date"
                    value={customFrom}
                    onChange={(e) => setCustomFrom(e.target.value)}
                    className="px-2.5 py-1.5 rounded-xl bg-[color:var(--store-card-bg)] border border-[color:var(--store-border)] text-white text-xs focus:outline-none"
                  />
                </label>
                <label className="flex items-center gap-1.5 text-[color:var(--store-text-muted)]">
                  <span>Hasta</span>
                  <input
                    type="date"
                    value={customTo}
                    onChange={(e) => setCustomTo(e.target.value)}
                    className="px-2.5 py-1.5 rounded-xl bg-[color:var(--store-card-bg)] border border-[color:var(--store-border)] text-white text-xs focus:outline-none"
                  />
                </label>
              </div>
            )}

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => handleExportBackup('csv')}
                disabled={exportingFormat !== null}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold bg-white/5 hover:bg-white/10 text-white border border-[color:var(--store-border)] transition-colors disabled:opacity-50"
              >
                {exportingFormat === 'csv' ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Download className="w-3.5 h-3.5" style={{ color: primaryColor }} />
                )}
                <span>Descargar {period === 'month' ? 'Mes' : 'Rango'} (CSV)</span>
              </button>
              <button
                type="button"
                onClick={() => handleExportBackup('xls')}
                disabled={exportingFormat !== null}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold bg-emerald-500/15 hover:bg-emerald-500/25 text-emerald-300 border border-emerald-500/35 transition-colors disabled:opacity-50"
              >
                {exportingFormat === 'xls' ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <FileSpreadsheet className="w-3.5 h-3.5" />
                )}
                <span>Excel (.xls)</span>
              </button>
            </div>
          </div>
        )}
      </div>

      {loading ? (
        <div className="flex flex-col items-center justify-center py-24 space-y-3 no-print">
          <Loader2 className="w-10 h-10 animate-spin" style={{ color: primaryColor }} />
          <p className="text-xs text-[color:var(--store-text-muted)]">
            Calculando métricas y consolidando comandas...
          </p>
        </div>
      ) : (
        <div className="space-y-8 no-print">
          {/* KPIs Grid */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-5">
            {kpis.map((kpi) => (
              <div
                key={kpi.name}
                className="glass-panel p-6 rounded-2xl border-l-4 transition-all hover:-translate-y-0.5 shadow-lg"
                style={{ borderLeftColor: primaryColor }}
              >
                <div className="flex justify-between items-start">
                  <div>
                    <p className="text-xs font-semibold text-[color:var(--store-text-muted)] uppercase tracking-wider">
                      {kpi.name}
                    </p>
                    <p className="mt-2 text-3xl font-bold text-white font-rustic">{kpi.value}</p>
                  </div>
                  <div className={`p-3 rounded-2xl ${kpi.bg}`}>
                    <kpi.icon className={`w-6 h-6 ${kpi.color}`} />
                  </div>
                </div>
                <div className="mt-4 flex items-center text-xs">
                  <span className={`${kpi.color} font-medium truncate`}>{kpi.trend}</span>
                </div>
              </div>
            ))}
          </div>

          {/* Main Charts & Inventory Alerts */}
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
            {/* Real Chart */}
            <div className="lg:col-span-2 glass-panel rounded-2xl p-6 flex flex-col justify-between shadow-xl">
              <div className="flex items-center justify-between mb-6 pb-2 border-b border-[color:var(--store-border)]">
                <div>
                  <h2 className="text-lg font-bold font-rustic text-white">
                    {period === 'today' && 'Ventas por Franja Horaria (Jornada de Hoy)'}
                    {period === 'week' && 'Ventas Diarias (Últimos 7 días)'}
                    {period === 'month' && `Evolución por Semanas (${resolvedPeriodMeta.label})`}
                    {period === 'custom' && `Evolución del Período (${resolvedPeriodMeta.label})`}
                    {period === 'all' && 'Facturación Consolidada Histórica'}
                  </h2>
                  <p className="text-xs text-[color:var(--store-text-muted)] mt-0.5">
                    Calculado en base a {stats?.totalOrders || 0} comanda(s) válidas en este período.
                  </p>
                </div>
                <span className="text-xs font-bold font-rustic" style={{ color: primaryColor }}>
                  Total: ${totalSales.toLocaleString('es-AR')}
                </span>
              </div>

              {!stats?.chartData || stats.chartData.length === 0 || maxSales === 0 ? (
                <div className="h-64 flex flex-col items-center justify-center text-[color:var(--store-text-faint)] text-xs">
                  <Clock className="w-8 h-8 mb-2 opacity-40" />
                  <span>Sin ventas registradas en las franjas de este período.</span>
                  <span className="text-[11px] mt-1 text-[color:var(--store-text-muted)]">
                    Los nuevos pedidos ingresados desde POS o Tienda aparecerán aquí al instante.
                  </span>
                </div>
              ) : (
                <div>
                  <div className="h-64 flex items-end justify-between gap-3 pt-6 pb-2 px-2">
                    {stats.chartData.map((bar, i) => {
                      const heightPercent = maxSales > 0 ? Math.round((bar.sales / maxSales) * 100) : 0
                      const barHeight = Math.max(heightPercent, bar.sales > 0 ? 8 : 2)

                      return (
                        <div key={i} className="flex-1 flex flex-col items-center h-full justify-end group relative">
                          <div className="absolute -top-12 opacity-0 group-hover:opacity-100 transition-opacity bg-black/90 backdrop-blur-md border border-white/20 text-white text-[11px] py-1 px-2.5 rounded-lg whitespace-nowrap pointer-events-none shadow-xl z-20">
                            <p className="font-bold">{bar.fullLabel || bar.label}</p>
                            <p className="text-emerald-400 font-rustic">
                              ${bar.sales.toLocaleString('es-AR')}
                            </p>
                            <p className="text-[10px] text-gray-300">{bar.orders} pedido(s)</p>
                          </div>

                          {bar.sales > 0 && (
                            <span className="text-[10px] font-bold text-white/70 mb-1.5 hidden sm:block">
                              ${bar.sales >= 1000 ? `${Math.round(bar.sales / 1000)}k` : bar.sales}
                            </span>
                          )}

                          <div
                            className="w-full rounded-t-lg transition-all duration-500 group-hover:brightness-125 shadow-md"
                            style={{
                              height: `${barHeight}%`,
                              backgroundColor:
                                bar.sales > 0 ? primaryColor : 'var(--store-border, rgba(255,255,255,0.08))',
                              minHeight: '4px'
                            }}
                          />
                        </div>
                      )
                    })}
                  </div>

                  <div className="flex justify-between text-xs text-[color:var(--store-text-muted)] mt-3 border-t border-[color:var(--store-border)] pt-2 px-1">
                    {stats.chartData.map((bar, i) => (
                      <span key={i} className="text-center font-medium text-[11px]">
                        {bar.label}
                      </span>
                    ))}
                  </div>
                </div>
              )}
            </div>

            {/* Insumos Críticos & Alertas */}
            <div className="glass-panel rounded-2xl p-6 flex flex-col justify-between shadow-xl">
              <div>
                <div className="flex items-center justify-between mb-4 pb-2 border-b border-[color:var(--store-border)]">
                  <div>
                    <h2 className="text-lg font-bold font-rustic text-white">Alertas de Inventario</h2>
                    <p className="text-xs text-[color:var(--store-text-muted)]">Materias primas bajo stock mínimo</p>
                  </div>
                  <span
                    className="text-xs px-2.5 py-1 rounded-full font-bold border"
                    style={{
                      backgroundColor: `${primaryColor}20`,
                      borderColor: `${primaryColor}40`,
                      color: primaryColor
                    }}
                  >
                    {inventory.length} Críticos
                  </span>
                </div>

                {inventory.length === 0 ? (
                  <div className="py-12 text-center text-[color:var(--store-text-muted)] text-xs">
                    <CheckCircle2 className="w-10 h-10 mx-auto text-emerald-400 mb-2 opacity-80" />
                    <p className="font-semibold text-white">Stock en niveles óptimos</p>
                    <p className="mt-1">No hay materias primas por debajo de su umbral mínimo.</p>
                  </div>
                ) : (
                  <ul className="space-y-3 overflow-y-auto max-h-[300px] pr-1">
                    {inventory.map((item) => (
                      <li
                        key={item.id}
                        className="flex justify-between items-center bg-[color:var(--store-subtle-bg)] p-3 rounded-xl border border-[color:var(--store-border)]"
                      >
                        <div>
                          <p className="font-semibold text-sm text-red-400">{item.name}</p>
                          <p className="text-xs text-[color:var(--store-text-muted)]">
                            Quedan{' '}
                            <strong className="text-white">
                              {item.quantity_available} {item.unit}
                            </strong>{' '}
                            (Mín: {item.min_stock})
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => handleRefill(item.id, item.name)}
                          disabled={refillLoadingId === item.id}
                          className="text-xs font-semibold px-3 py-1.5 rounded-lg border transition-all hover:bg-white/10 flex items-center gap-1.5 disabled:opacity-50"
                          style={{ borderColor: `${primaryColor}60`, color: primaryColor }}
                        >
                          {refillLoadingId === item.id ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          ) : (
                            <span>+10 {item.unit}</span>
                          )}
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </div>

              <div className="mt-4 pt-3 border-t border-[color:var(--store-border)]">
                <Link
                  href={adminHref('/admin/inventario')}
                  className="text-xs font-semibold flex items-center justify-between text-[color:var(--store-text-muted)] hover:text-white transition-colors"
                >
                  <span>Ver inventario completo y movimientos</span>
                  <ArrowRight className="w-3.5 h-3.5" style={{ color: primaryColor }} />
                </Link>
              </div>
            </div>
          </div>

          {/* Secondary Stats Row: Medios de Pago (desglose 4 vías), Modalidad & Top Platos */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
            {/* Medios de Pago */}
            <div className="glass-panel p-6 rounded-2xl shadow-xl flex flex-col justify-between">
              <div>
                <h3 className="font-rustic font-bold text-base text-white mb-1 flex items-center gap-2">
                  <Banknote className="w-4 h-4" style={{ color: primaryColor }} />
                  <span>Desglose por Medio de Pago</span>
                </h3>
                <p className="text-xs text-[color:var(--store-text-muted)] mb-4">Ingresos de este período</p>

                <div className="space-y-3">
                  {paymentBreakdownRows.map((row) => {
                    const Icon = row.icon
                    const pct = totalSales > 0 ? (row.amount / totalSales) * 100 : 0
                    return (
                      <div key={row.label}>
                        <div className="flex justify-between text-xs mb-1">
                          <span className="text-white font-medium flex items-center gap-1.5">
                            <Icon className={`w-3.5 h-3.5 ${row.textClass}`} /> {row.label}
                          </span>
                          <span className={`font-rustic font-bold ${row.textClass}`}>
                            ${row.amount.toLocaleString('es-AR')} ({row.count})
                          </span>
                        </div>
                        <div className="w-full bg-[color:var(--store-subtle-bg)] h-1.5 rounded-full overflow-hidden">
                          <div
                            className={`${row.barClass} h-full rounded-full transition-all`}
                            style={{ width: `${pct}%` }}
                          />
                        </div>
                      </div>
                    )
                  })}
                </div>
              </div>

              <div className="mt-5 pt-3 border-t border-[color:var(--store-border)] text-xs text-[color:var(--store-text-muted)] flex justify-between">
                <span>Total Facturado:</span>
                <span className="font-bold text-white font-rustic">
                  ${totalSales.toLocaleString('es-AR')}
                </span>
              </div>
            </div>

            {/* Modalidad de Pedido */}
            <div className="glass-panel p-6 rounded-2xl shadow-xl flex flex-col justify-between">
              <div>
                <h3 className="font-rustic font-bold text-base text-white mb-1 flex items-center gap-2">
                  <Truck className="w-4 h-4" style={{ color: primaryColor }} />
                  <span>Modalidad de Despacho</span>
                </h3>
                <p className="text-xs text-[color:var(--store-text-muted)] mb-4">Delivery vs Retiro / Salón</p>

                <div className="space-y-4">
                  <div>
                    <div className="flex justify-between text-xs mb-1">
                      <span className="text-white font-medium flex items-center gap-1.5">
                        <Truck className="w-3.5 h-3.5 text-amber-400" /> Delivery
                      </span>
                      <span className="font-rustic font-bold text-amber-400">
                        ${(stats?.deliverySales || 0).toLocaleString('es-AR')} ({stats?.deliveryOrdersCount || 0} com.)
                      </span>
                    </div>
                    <div className="w-full bg-[color:var(--store-subtle-bg)] h-2 rounded-full overflow-hidden">
                      <div
                        className="bg-amber-500 h-full rounded-full transition-all"
                        style={{
                          width: `${totalSales > 0 ? ((stats?.deliverySales || 0) / totalSales) * 100 : 0}%`
                        }}
                      />
                    </div>
                  </div>

                  <div>
                    <div className="flex justify-between text-xs mb-1">
                      <span className="text-white font-medium flex items-center gap-1.5">
                        <Store className="w-3.5 h-3.5 text-purple-400" /> Mostrador / Retiro / Salón
                      </span>
                      <span className="font-rustic font-bold text-purple-400">
                        ${(stats?.pickupSales || 0).toLocaleString('es-AR')} ({stats?.pickupOrdersCount || 0} com.)
                      </span>
                    </div>
                    <div className="w-full bg-[color:var(--store-subtle-bg)] h-2 rounded-full overflow-hidden">
                      <div
                        className="bg-purple-500 h-full rounded-full transition-all"
                        style={{
                          width: `${totalSales > 0 ? ((stats?.pickupSales || 0) / totalSales) * 100 : 0}%`
                        }}
                      />
                    </div>
                  </div>
                </div>
              </div>

              <div className="mt-6 pt-3 border-t border-[color:var(--store-border)] text-xs text-[color:var(--store-text-muted)] flex justify-between">
                <span>Tasa de entrega completada:</span>
                <span className="font-bold text-emerald-400">
                  {totalOrders > 0 ? `${Math.round(((stats?.completedOrders || 0) / totalOrders) * 100)}%` : '0%'}
                </span>
              </div>
            </div>

            {/* Platos Más Vendidos */}
            <div className="glass-panel p-6 rounded-2xl shadow-xl flex flex-col justify-between">
              <div>
                <h3 className="font-rustic font-bold text-base text-white mb-1 flex items-center gap-2">
                  <Award className="w-4 h-4" style={{ color: primaryColor }} />
                  <span>Platos Más Pedidos</span>
                </h3>
                <p className="text-xs text-[color:var(--store-text-muted)] mb-3">Ranking de ventas del período</p>

                {!stats?.topProducts || stats.topProducts.length === 0 ? (
                  <p className="text-xs text-[color:var(--store-text-muted)] py-6 text-center">
                    Aún no hay platos registrados en este período.
                  </p>
                ) : (
                  <ul className="space-y-2.5">
                    {stats.topProducts.map((p, index) => (
                      <li
                        key={index}
                        className="flex items-center justify-between text-xs bg-[color:var(--store-subtle-bg)] p-2.5 rounded-xl border border-[color:var(--store-border)]"
                      >
                        <div className="flex items-center gap-2 overflow-hidden">
                          <span
                            className="w-5 h-5 rounded-full flex items-center justify-center text-[10px] font-bold shrink-0"
                            style={{
                              backgroundColor: index === 0 ? primaryColor : 'rgba(255,255,255,0.1)',
                              color: index === 0 ? '#151210' : '#fff'
                            }}
                          >
                            {index + 1}
                          </span>
                          <span className="font-medium text-white truncate">{p.name}</span>
                        </div>
                        <div className="text-right shrink-0 ml-2">
                          <span className="font-bold text-white">{p.quantity} u.</span>
                          <span className="text-[10px] text-[color:var(--store-text-muted)] block font-rustic">
                            ${p.revenue.toLocaleString('es-AR')}
                          </span>
                        </div>
                      </li>
                    ))}
                  </ul>
                )}
              </div>

              <div className="mt-4 pt-3 border-t border-[color:var(--store-border)]">
                <Link
                  href={adminHref('/admin/productos')}
                  className="text-xs font-semibold flex items-center justify-between text-[color:var(--store-text-muted)] hover:text-white transition-colors"
                >
                  <span>Gestionar catálogo y recetas</span>
                  <ArrowRight className="w-3.5 h-3.5" style={{ color: primaryColor }} />
                </Link>
              </div>
            </div>
          </div>

          {/* ================================================================= */}
          {/* HISTÓRICO DE COMANDAS & PEDIDOS (PAGINADO SERVER-SIDE + BACKUP)  */}
          {/* ================================================================= */}
          <div className="glass-panel rounded-2xl overflow-hidden shadow-2xl">
            <div className="p-5 border-b border-[color:var(--store-border)] space-y-4">
              <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
                <div>
                  <h2 className="text-lg font-bold font-rustic text-white flex items-center gap-2">
                    <span>Historial de Comandas & Pedidos</span>
                    <span className="text-xs font-mono px-2 py-0.5 rounded-full bg-white/10 text-[color:var(--store-text-soft)]">
                      {totalOrdersCount}
                    </span>
                  </h2>
                  <p className="text-xs text-[color:var(--store-text-muted)]">
                    Período: <strong className="text-white/90">{resolvedPeriodMeta.label}</strong> • Paginación del lado del servidor para rendimiento óptimo.
                  </p>
                </div>

                {/* Botones de Exportar Backup (CSV / Excel) */}
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => handleExportBackup('csv')}
                    disabled={exportingFormat !== null || totalOrdersCount === 0}
                    className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold bg-[color:var(--store-subtle-bg)] hover:bg-white/10 text-white border border-[color:var(--store-border)] transition-colors disabled:opacity-40"
                    title="Descargar respaldo en formato CSV sin borrar datos de la base"
                  >
                    {exportingFormat === 'csv' ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Download className="w-3.5 h-3.5" style={{ color: primaryColor }} />
                    )}
                    <span>Exportar Backup (CSV)</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => handleExportBackup('xls')}
                    disabled={exportingFormat !== null || totalOrdersCount === 0}
                    className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold bg-emerald-500/15 hover:bg-emerald-500/25 text-emerald-300 border border-emerald-500/35 transition-colors disabled:opacity-40"
                    title="Descargar respaldo en formato Excel (.xls) sin borrar datos de la base"
                  >
                    {exportingFormat === 'xls' ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <FileSpreadsheet className="w-3.5 h-3.5" />
                    )}
                    <span>Descargar Excel</span>
                  </button>
                </div>
              </div>

              {/* Filtros Server-Side */}
              <div className="flex flex-wrap items-center justify-between gap-2.5">
                <div className="flex flex-wrap items-center gap-2.5 flex-1">
                  <div className="relative flex-1 min-w-[200px] max-w-xs">
                    <Search className="w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2 text-[color:var(--store-text-faint)]" />
                    <input
                      type="text"
                      value={orderSearch}
                      onChange={(e) => setOrderSearch(e.target.value)}
                      placeholder="Buscar código (#...), cliente o tel..."
                      className="w-full pl-8 pr-3 py-1.5 rounded-xl text-xs bg-[color:var(--store-subtle-bg)] border border-[color:var(--store-border)] text-white focus:outline-none focus:border-[var(--brand-primary,#e59324)]"
                    />
                  </div>

                  <select
                    value={statusFilter}
                    onChange={(e) => setStatusFilter(e.target.value)}
                    className="px-3 py-1.5 rounded-xl text-xs bg-[color:var(--store-subtle-bg)] border border-[color:var(--store-border)] text-white focus:outline-none"
                  >
                    <option value="all">Todos los estados</option>
                    <option value="pending">Pendientes</option>
                    <option value="preparing">En Preparación</option>
                    <option value="ready">Listos</option>
                    <option value="delivering">En Camino</option>
                    <option value="completed">Entregados</option>
                    <option value="cancelled">Cancelados</option>
                  </select>

                  <select
                    value={paymentFilter}
                    onChange={(e) => setPaymentFilter(e.target.value)}
                    className="px-3 py-1.5 rounded-xl text-xs bg-[color:var(--store-subtle-bg)] border border-[color:var(--store-border)] text-white focus:outline-none"
                  >
                    <option value="all">Todos los pagos</option>
                    <option value="cash">Efectivo</option>
                    <option value="transfer">Transferencia</option>
                    <option value="mercadopago">Mercado Pago / QR</option>
                    <option value="card">Tarjeta</option>
                  </select>
                </div>

                {/* Tamaño de página */}
                <div className="flex items-center gap-2 text-xs text-[color:var(--store-text-muted)]">
                  <span>Por página:</span>
                  <select
                    value={pageSize}
                    onChange={(e) => setPageSize(Number(e.target.value))}
                    className="px-2.5 py-1.5 rounded-xl text-xs bg-[color:var(--store-subtle-bg)] border border-[color:var(--store-border)] text-white focus:outline-none"
                  >
                    <option value={20}>20</option>
                    <option value={25}>25</option>
                    <option value={50}>50</option>
                  </select>
                </div>
              </div>
            </div>

            <div className="overflow-x-auto relative">
              {tableLoading && (
                <div className="absolute inset-0 bg-black/35 backdrop-blur-[1px] z-10 flex items-center justify-center">
                  <div className="flex items-center gap-2 px-4 py-2 rounded-xl bg-[#1b1410] border border-[color:var(--store-border)] text-xs text-white shadow-xl">
                    <Loader2 className="w-4 h-4 animate-spin" style={{ color: primaryColor }} />
                    <span>Cargando página {currentPage}...</span>
                  </div>
                </div>
              )}

              <table className="w-full text-left text-xs border-collapse">
                <thead>
                  <tr className="bg-[color:var(--store-subtle-bg)] text-[color:var(--store-text-muted)] border-b border-[color:var(--store-border)]">
                    <th className="p-3.5 font-semibold">Comanda</th>
                    <th className="p-3.5 font-semibold">Fecha y Hora</th>
                    <th className="p-3.5 font-semibold">Cliente</th>
                    <th className="p-3.5 font-semibold">Modalidad</th>
                    <th className="p-3.5 font-semibold">Pago</th>
                    <th className="p-3.5 font-semibold">Estado</th>
                    <th className="p-3.5 font-semibold text-right">Total</th>
                    <th className="p-3.5 font-semibold text-center">Detalle</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[color:var(--store-border)]">
                  {pagedOrders.length === 0 ? (
                    <tr>
                      <td colSpan={8} className="p-10 text-center text-[color:var(--store-text-muted)]">
                        No se encontraron pedidos en este período con los filtros aplicados.
                      </td>
                    </tr>
                  ) : (
                    pagedOrders.map((order) => {
                      const dateObj = new Date(order.created_at)
                      const pmLower = (order.payment_method || '').toLowerCase()
                      const isCash = pmLower === 'cash' || pmLower === 'efectivo'

                      return (
                        <tr
                          key={order.id}
                          className={`hover:bg-[color:var(--store-subtle-bg)] transition-colors cursor-pointer ${
                            recentLiveOrderId === order.id ? 'bg-emerald-500/10' : ''
                          }`}
                          onClick={() => setSelectedOrder(order)}
                        >
                          <td className="p-3.5 font-mono font-bold text-white">
                            <span className="inline-flex items-center gap-1.5">
                              <span>#{String(order.id).split('-')[0].slice(0, 8).toUpperCase()}</span>
                              {recentLiveOrderId === order.id && (
                                <span className="px-1.5 py-0.5 rounded text-[9px] font-sans font-bold uppercase bg-emerald-500/20 text-emerald-300 border border-emerald-500/40">
                                  Nuevo
                                </span>
                              )}
                            </span>
                          </td>
                          <td className="p-3.5 text-[color:var(--store-text-muted)] whitespace-nowrap">
                            {dateObj.toLocaleDateString('es-AR', { day: '2-digit', month: '2-digit', year: '2-digit' })}{' '}
                            • {dateObj.toLocaleTimeString('es-AR', { hour: '2-digit', minute: '2-digit' })}
                          </td>
                          <td className="p-3.5 text-white font-medium">
                            {order.guest_name || 'Cliente en Mostrador'}
                          </td>
                          <td className="p-3.5 whitespace-nowrap">
                            {order.delivery_type === 'delivery' ? (
                              <span className="inline-flex items-center gap-1 text-amber-400">
                                <Truck className="w-3 h-3" /> Delivery
                              </span>
                            ) : order.delivery_type === 'dine_in' ? (
                              <span className="inline-flex items-center gap-1 text-emerald-400">
                                <UtensilsCrossed className="w-3 h-3" /> Salón
                              </span>
                            ) : (
                              <span className="inline-flex items-center gap-1 text-purple-400">
                                <Store className="w-3 h-3" /> Retiro
                              </span>
                            )}
                          </td>
                          <td className="p-3.5 whitespace-nowrap">
                            <span
                              className={`px-2 py-0.5 rounded-full text-[10px] font-semibold border ${
                                isCash
                                  ? 'bg-emerald-500/20 text-emerald-400 border-emerald-500/30'
                                  : 'bg-blue-500/20 text-blue-300 border-blue-500/30'
                              }`}
                            >
                              {formatPaymentMethodLabel(order.payment_method)}
                            </span>
                          </td>
                          <td className="p-3.5 whitespace-nowrap">
                            {order.status === 'completed' && (
                              <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-emerald-500/20 text-emerald-300">
                                Entregado
                              </span>
                            )}
                            {order.status === 'delivering' && (
                              <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-sky-500/20 text-sky-300">
                                En Camino
                              </span>
                            )}
                            {order.status === 'ready' && (
                              <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-emerald-500/20 text-emerald-400">
                                ¡Listo!
                              </span>
                            )}
                            {order.status === 'preparing' && (
                              <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-orange-500/20 text-orange-400">
                                En Preparación
                              </span>
                            )}
                            {order.status === 'pending' && (
                              <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-amber-500/20 text-amber-400">
                                Pendiente
                              </span>
                            )}
                            {order.status === 'cancelled' && (
                              <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-red-500/20 text-red-300">
                                Cancelado
                              </span>
                            )}
                          </td>
                          <td className="p-3.5 text-right font-rustic font-bold text-white text-sm whitespace-nowrap">
                            ${Number(order.total_amount).toLocaleString('es-AR')}
                          </td>
                          <td className="p-3.5 text-center">
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation()
                                setSelectedOrder(order)
                              }}
                              className="p-1.5 hover:bg-white/10 rounded-lg text-[color:var(--store-text-muted)] hover:text-white transition-colors"
                              title="Ver comanda completa"
                            >
                              <Eye className="w-4 h-4" />
                            </button>
                          </td>
                        </tr>
                      )
                    })
                  )}
                </tbody>
              </table>
            </div>

            {/* Footer de Paginación Server-Side */}
            <div className="px-5 py-3.5 border-t border-[color:var(--store-border)] bg-[color:var(--store-subtle-bg)] flex flex-col sm:flex-row items-center justify-between gap-3 text-xs">
              <p className="text-[color:var(--store-text-muted)]">
                Mostrando{' '}
                <strong className="text-white">
                  {showingFrom}–{showingTo}
                </strong>{' '}
                de <strong className="text-white">{totalOrdersCount}</strong> pedido
                {totalOrdersCount === 1 ? '' : 's'} (Página{' '}
                <strong className="text-white">{currentPage}</strong> de{' '}
                <strong className="text-white">{totalPages}</strong>)
              </p>

              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => setCurrentPage(1)}
                  disabled={currentPage <= 1 || tableLoading}
                  className="p-1.5 rounded-lg border border-[color:var(--store-border)] text-[color:var(--store-text-muted)] hover:text-white hover:bg-white/5 disabled:opacity-35"
                  title="Primera página"
                >
                  <ChevronsLeft className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
                  disabled={currentPage <= 1 || tableLoading}
                  className="px-2.5 py-1.5 rounded-lg border border-[color:var(--store-border)] text-[color:var(--store-text-muted)] hover:text-white hover:bg-white/5 disabled:opacity-35 inline-flex items-center gap-1"
                >
                  <ChevronLeft className="w-3.5 h-3.5" />
                  <span className="hidden sm:inline">Anterior</span>
                </button>

                {visiblePageNumbers.map((num) => (
                  <button
                    key={num}
                    type="button"
                    onClick={() => setCurrentPage(num)}
                    disabled={tableLoading}
                    className={`min-w-8 px-2.5 py-1.5 rounded-lg text-xs font-bold border transition-all ${
                      num === currentPage
                        ? 'text-white border-transparent shadow'
                        : 'border-[color:var(--store-border)] text-[color:var(--store-text-muted)] hover:text-white hover:bg-white/5'
                    }`}
                    style={num === currentPage ? { backgroundColor: primaryColor } : undefined}
                  >
                    {num}
                  </button>
                ))}

                <button
                  type="button"
                  onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
                  disabled={currentPage >= totalPages || tableLoading}
                  className="px-2.5 py-1.5 rounded-lg border border-[color:var(--store-border)] text-[color:var(--store-text-muted)] hover:text-white hover:bg-white/5 disabled:opacity-35 inline-flex items-center gap-1"
                >
                  <span className="hidden sm:inline">Siguiente</span>
                  <ChevronRight className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => setCurrentPage(totalPages)}
                  disabled={currentPage >= totalPages || tableLoading}
                  className="p-1.5 rounded-lg border border-[color:var(--store-border)] text-[color:var(--store-text-muted)] hover:text-white hover:bg-white/5 disabled:opacity-35"
                  title="Última página"
                >
                  <ChevronsRight className="w-4 h-4" />
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* MODAL 1: Detalle Completo de Comanda (con actualización de estado en vivo) */}
      {selectedOrder && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm animate-in fade-in no-print"
          onClick={() => setSelectedOrder(null)}
        >
          <div
            className="bg-[color:var(--store-card-bg)] border border-[color:var(--store-border)] rounded-3xl p-6 md:p-8 max-w-lg w-full shadow-2xl text-left max-h-[90vh] overflow-y-auto"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex justify-between items-start mb-4 pb-3 border-b border-[color:var(--store-border)]">
              <div>
                <span className="text-[10px] text-[color:var(--store-text-muted)] uppercase tracking-wider font-semibold">
                  Comanda
                </span>
                <h3 className="font-rustic font-bold text-2xl text-white font-mono">
                  #{String(selectedOrder.id).split('-')[0].toUpperCase()}
                </h3>
                <p className="text-xs text-[color:var(--store-text-muted)] mt-0.5">
                  Registrada el {new Date(selectedOrder.created_at).toLocaleString('es-AR')}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSelectedOrder(null)}
                className="p-1.5 rounded-xl hover:bg-white/10 text-[color:var(--store-text-muted)] hover:text-white"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Selector de Estado en Vivo desde Gerencia/Caja */}
            <div className="mb-4 p-3.5 rounded-2xl bg-[color:var(--store-subtle-bg)] border border-[color:var(--store-border)] space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-bold uppercase tracking-wider text-[color:var(--store-text-muted)]">
                  Estado de la Comanda (actualiza al cliente en vivo)
                </span>
                {updatingOrderStatus && <Loader2 className="w-3.5 h-3.5 animate-spin text-amber-400" />}
              </div>
              <div className="flex flex-wrap gap-1.5">
                {STATUS_TRANSITIONS.map((st) => {
                  const active = selectedOrder.status === st.value
                  return (
                    <button
                      key={st.value}
                      type="button"
                      disabled={updatingOrderStatus || active}
                      onClick={() => handleManualStatusUpdate(selectedOrder.id, st.value)}
                      className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold border transition-all ${
                        active
                          ? 'text-white border-transparent shadow'
                          : 'bg-black/25 text-[color:var(--store-text-muted)] border-[color:var(--store-border)] hover:text-white hover:bg-white/10'
                      }`}
                      style={
                        active
                          ? { backgroundColor: st.value === 'cancelled' ? '#dc2626' : primaryColor }
                          : undefined
                      }
                    >
                      {st.label}
                    </button>
                  )
                })}
              </div>
            </div>

            {/* Client & Delivery Info */}
            <div className="bg-[color:var(--store-subtle-bg)] p-4 rounded-2xl border border-[color:var(--store-border)] mb-5 text-xs space-y-1.5">
              <p>
                <strong className="text-white">Cliente:</strong> {selectedOrder.guest_name || 'Mostrador'}
              </p>
              {selectedOrder.guest_phone && (
                <p>
                  <strong className="text-white">Teléfono:</strong> {selectedOrder.guest_phone}
                </p>
              )}
              <p>
                <strong className="text-white">Modalidad:</strong>{' '}
                {selectedOrder.delivery_type === 'delivery'
                  ? 'Envío a Domicilio'
                  : selectedOrder.delivery_type === 'dine_in'
                    ? 'Salón / Mesa'
                    : 'Retiro en Local'}
              </p>
              {selectedOrder.guest_address && (
                <p>
                  <strong className="text-white">Dirección de Entrega:</strong> {selectedOrder.guest_address}
                </p>
              )}
              <p>
                <strong className="text-white">Medio de Pago:</strong>{' '}
                {formatPaymentMethodLabel(selectedOrder.payment_method)}
              </p>
              {selectedOrder.notes && (
                <p className="pt-2 text-amber-300 italic border-t border-white/10">
                  <strong>Aclaración para cocina:</strong> &ldquo;{selectedOrder.notes}&rdquo;
                </p>
              )}
            </div>

            {/* Platos en la comanda */}
            <div className="mb-6">
              <h4 className="text-xs font-semibold text-[color:var(--store-text-muted)] uppercase tracking-wider mb-2">
                Platos Solicitados
              </h4>
              <div className="space-y-2 max-h-48 overflow-y-auto pr-1">
                {selectedOrder.order_items?.map((item: any, i: number) => (
                  <div
                    key={i}
                    className="flex justify-between items-center text-xs bg-[color:var(--store-subtle-bg)] p-2.5 rounded-xl"
                  >
                    <span className="text-white font-medium">
                      {item.quantity}x {item.products?.name || 'Plato del Menú'}
                    </span>
                    <span className="font-rustic font-bold text-white">
                      ${(Number(item.quantity) * Number(item.unit_price)).toLocaleString('es-AR')}
                    </span>
                  </div>
                ))}
              </div>
            </div>

            {/* Total */}
            <div className="flex justify-between items-center pt-4 border-t border-[color:var(--store-border)] mb-6">
              <span className="text-sm font-semibold text-white">Total Abonado</span>
              <span className="text-2xl font-bold font-rustic" style={{ color: primaryColor }}>
                ${Number(selectedOrder.total_amount).toLocaleString('es-AR')}
              </span>
            </div>

            <button
              type="button"
              onClick={() => setSelectedOrder(null)}
              className="w-full btn-primary py-2.5 text-xs font-bold"
            >
              Cerrar Detalle
            </button>
          </div>
        </div>
      )}

      {/* MODAL 2: Arqueo & Cierre de Caja Profesional Estilo Comprobante Argentino (Z) */}
      <ArqueoCierreCajaModal
        isOpen={isZReportOpen}
        onClose={() => setIsZReportOpen(false)}
        restaurant={restaurant}
        userProfile={userProfile}
        stats={stats}
        periodLabel={resolvedPeriodMeta.label}
      />
    </div>
  )
}
