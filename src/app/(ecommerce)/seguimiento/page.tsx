'use client'

import { useState, useEffect, useCallback, useRef } from 'react'
import {
  Search,
  Flame,
  Clock,
  CheckCircle2,
  Utensils,
  ChefHat,
  Loader2,
  Sparkles,
  RefreshCw,
  Truck,
  XCircle,
  Copy,
  Check,
  Radio,
  AlertCircle
} from 'lucide-react'
import {
  getOrderById,
  isSampleRestaurantId,
  type OrderStatus,
  type PublicTrackedOrder
} from '@/lib/api'
import { subscribeToStoreRealtime } from '@/lib/realtime'
import { useStoreTenant } from '@/lib/useStoreTenant'
import { supabase } from '@/lib/supabase'

let trackingChannelSeq = 0

interface StatusStepConfig {
  key: OrderStatus
  text: string
  desc: string
  icon: typeof Clock
}

function getOrderSteps(deliveryType?: string): StatusStepConfig[] {
  const isDelivery = deliveryType === 'delivery'
  const isDineIn = deliveryType === 'dine_in'

  const base: StatusStepConfig[] = [
    {
      key: 'pending',
      text: 'Pendiente • Comanda Recibida',
      desc: 'Tu pedido fue registrado y está en cola para entrar a la cocina.',
      icon: Clock
    },
    {
      key: 'preparing',
      text: 'En Preparación',
      desc: 'Nuestros cocineros están preparando tus platos en este momento.',
      icon: Flame
    },
    {
      key: 'ready',
      text: isDelivery
        ? 'Listo para Despachar'
        : isDineIn
          ? '¡Listo para Servir!'
          : '¡Listo para Retirar!',
      desc: isDelivery
        ? 'Tu pedido está empaquetado, caliente y aguardando al repartidor.'
        : isDineIn
          ? 'Tus platos ya salen de cocina hacia tu mesa.'
          : 'Ya podés pasar por el mostrador a retirar tu pedido calentito.',
      icon: ChefHat
    }
  ]

  if (isDelivery) {
    base.push({
      key: 'delivering',
      text: 'En Camino',
      desc: 'El repartidor salió del local y va rumbo a tu domicilio.',
      icon: Truck
    })
  }

  base.push({
    key: 'completed',
    text: 'Entregado',
    desc: '¡Buen provecho! Gracias por elegirnos.',
    icon: CheckCircle2
  })

  return base
}

function getStatusBadgeLabel(status: OrderStatus, deliveryType?: string): string {
  switch (status) {
    case 'pending':
      return 'Pendiente'
    case 'preparing':
      return 'En preparación'
    case 'ready':
      return deliveryType === 'delivery' ? 'Listo para despachar' : 'Listo para retirar'
    case 'delivering':
      return 'En camino'
    case 'completed':
      return 'Entregado'
    case 'cancelled':
      return 'Cancelado'
    default:
      return 'En proceso'
  }
}

export default function TrackingPage() {
  const { restaurant, ready } = useStoreTenant()
  const primaryColor = restaurant?.primary_color || '#e59324'

  const [orderId, setOrderId] = useState('')
  const [order, setOrder] = useState<PublicTrackedOrder | null>(null)
  const [loading, setLoading] = useState(false)
  const [refreshing, setRefreshing] = useState(false)
  const [error, setError] = useState('')
  const [liveConnected, setLiveConnected] = useState(false)
  const [statusNotice, setStatusNotice] = useState<string | null>(null)
  const [lastUpdatedAt, setLastUpdatedAt] = useState<Date | null>(null)
  const [copiedCode, setCopiedCode] = useState(false)

  const prevStatusRef = useRef<OrderStatus | null>(null)
  const noticeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  const announceStatusChange = useCallback(
    (nextStatus: OrderStatus, deliveryType?: string) => {
      if (prevStatusRef.current && prevStatusRef.current !== nextStatus) {
        setStatusNotice(
          `Estado actualizado en vivo: ${getStatusBadgeLabel(nextStatus, deliveryType)}`
        )
        if (noticeTimerRef.current) clearTimeout(noticeTimerRef.current)
        noticeTimerRef.current = setTimeout(() => setStatusNotice(null), 5000)
      }
      prevStatusRef.current = nextStatus
    },
    []
  )

  useEffect(() => {
    return () => {
      if (noticeTimerRef.current) clearTimeout(noticeTimerRef.current)
    }
  }, [])

  const fetchOrder = useCallback(
    async (idToSearch: string, silent = false) => {
      const cleaned = idToSearch.trim().replace(/^#+/, '').trim()
      if (!cleaned) return

      if (cleaned.length < 5 || !/^[a-z0-9-]+$/i.test(cleaned)) {
        if (!silent) {
          setOrder(null)
          setError('Ingresá un código de seguimiento válido (al menos 5 caracteres, ej: B326ADF8).')
        }
        return
      }

      if (silent) {
        setRefreshing(true)
      } else {
        setLoading(true)
        setError('')
      }

      try {
        const data = await getOrderById(cleaned, restaurant?.id)
        if (data) {
          announceStatusChange(data.status, data.delivery_type)
          setOrder(data)
          setLastUpdatedAt(new Date())
          setError('')

          // Conservar el código en la URL sin perder ?negocio=
          if (!silent && typeof window !== 'undefined') {
            const url = new URL(window.location.href)
            url.searchParams.set('id', data.id)
            window.history.replaceState(null, '', url.pathname + url.search)
          }
        } else if (!silent) {
          setOrder(null)
          prevStatusRef.current = null
          setError(
            'No encontramos ningún pedido con ese código en este local. Verificá los caracteres e intentá nuevamente.'
          )
        }
      } catch (err) {
        console.error('Error fetching tracked order:', err)
        if (!silent) {
          setError('No pudimos consultar tu pedido por un problema de conexión. Intentá nuevamente.')
        }
      } finally {
        setLoading(false)
        setRefreshing(false)
      }
    },
    [restaurant?.id, announceStatusChange]
  )

  // Auto-cargar pedido cuando llega ?id=, ?order= o ?codigo= en la URL (esperando tenant listo)
  useEffect(() => {
    if (!ready || typeof window === 'undefined') return
    const params = new URLSearchParams(window.location.search)
    const queryId = params.get('id') || params.get('order') || params.get('codigo')
    if (queryId) {
      setOrderId(queryId)
      void fetchOrder(queryId, false)
    }
  }, [ready, fetchOrder])

  // Suscripción en tiempo real (Postgres Changes + Broadcast + Polling de respaldo)
  useEffect(() => {
    if (!order?.id) return

    const trackedId = order.id
    const trackedRestaurantId = order.restaurant_id || restaurant?.id
    const isTerminal = order.status === 'completed' || order.status === 'cancelled'
    const isFullUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
      trackedId
    )
    const isDemo = isSampleRestaurantId(trackedRestaurantId)

    let pgChannel: ReturnType<typeof supabase.channel> | null = null

    if (isFullUuid && !isDemo) {
      const channelName = `tracking-order-${trackedId}-${++trackingChannelSeq}-${Math.random().toString(36).slice(2, 7)}`
      pgChannel = supabase
        .channel(channelName)
        .on(
          'postgres_changes',
          {
            event: 'UPDATE',
            schema: 'public',
            table: 'orders',
            filter: `id=eq.${trackedId}`
          },
          (payload) => {
            const nextStatus = payload.new?.status as OrderStatus | undefined
            if (nextStatus) {
              setOrder((prev) => {
                if (!prev) return prev
                announceStatusChange(nextStatus, prev.delivery_type)
                return { ...prev, status: nextStatus }
              })
              setLastUpdatedAt(new Date())
            }
          }
        )
        .subscribe((status) => {
          if (status === 'SUBSCRIBED') setLiveConnected(true)
        })
    } else {
      setLiveConnected(true)
    }

    const unsubscribeBroadcast = subscribeToStoreRealtime(
      trackedRestaurantId,
      (evt) => {
        if (evt.orderId === trackedId && evt.status && evt.status !== 'items_synced') {
          const nextStatus = evt.status as OrderStatus
          setOrder((prev) => {
            if (!prev) return prev
            announceStatusChange(nextStatus, prev.delivery_type)
            return { ...prev, status: nextStatus }
          })
          setLastUpdatedAt(new Date())
        }
      },
      (connected) => {
        if (connected) setLiveConnected(true)
      }
    )

    // Polling automático de respaldo cada 4 segundos mientras la orden siga activa
    const pollTimer = !isTerminal
      ? setInterval(() => {
          void fetchOrder(trackedId, true)
        }, 4000)
      : null

    return () => {
      if (pollTimer) clearInterval(pollTimer)
      if (pgChannel) {
        supabase.removeChannel(pgChannel).catch(() => {})
      }
      unsubscribeBroadcast()
    }
  }, [order?.id, order?.restaurant_id, order?.status, restaurant?.id, fetchOrder, announceStatusChange])

  const handleSearch = (e: React.FormEvent) => {
    e.preventDefault()
    prevStatusRef.current = null
    void fetchOrder(orderId, false)
  }

  const handleCopyShortCode = async () => {
    if (!order?.short_code) return
    try {
      await navigator.clipboard.writeText(order.short_code)
      setCopiedCode(true)
      setTimeout(() => setCopiedCode(false), 2000)
    } catch {
      // Fallback silencioso
    }
  }

  const steps = getOrderSteps(order?.delivery_type)
  const isCancelled = order?.status === 'cancelled'
  const currentStepIndex = order
    ? steps.findIndex((s) => s.key === order.status)
    : -1

  return (
    <div className="max-w-3xl mx-auto px-4 py-14 min-h-[75vh]">
      {/* Header */}
      <div className="text-center mb-10">
        <div className="badge-rustic mb-4">
          <Sparkles className="w-3.5 h-3.5" style={{ color: primaryColor }} />
          <span>Cocina en Vivo</span>
        </div>
        <h1 className="text-3xl md:text-5xl font-bold font-rustic mb-4 text-[#fcf9f5]">
          Sigue el Estado de tu <span style={{ color: primaryColor }}>Comanda</span>
        </h1>
        <p className="text-[color:var(--store-text-muted)] max-w-md mx-auto text-sm leading-relaxed">
          Ingresá el código corto (ej: <strong>#B326ADF8</strong>) o el identificador completo que recibiste al confirmar tu pedido.
        </p>
      </div>

      {/* Search Input */}
      <form onSubmit={handleSearch} className="relative max-w-xl mx-auto mb-8 group">
        <input
          type="text"
          value={orderId}
          onChange={(e) => setOrderId(e.target.value)}
          placeholder="Código del pedido (ej: #B326ADF8 o UUID)"
          aria-label="Código de seguimiento del pedido"
          className="w-full bg-[color:var(--store-card-bg)] border border-[color:var(--store-border)] rounded-2xl pl-5 pr-32 py-4 text-sm md:text-base text-white placeholder-[color:var(--store-text-faint)] focus:outline-none focus:border-[var(--brand-primary,#e59324)] transition-all shadow-xl font-mono"
        />
        <button
          type="submit"
          disabled={loading}
          className="absolute right-2 top-2 bottom-2 btn-amber px-5 text-sm font-semibold flex items-center gap-1.5 disabled:opacity-50"
        >
          {loading ? (
            <Loader2 className="w-4 h-4 animate-spin text-white" />
          ) : (
            <>
              <Search className="w-4 h-4" />
              <span>Consultar</span>
            </>
          )}
        </button>
      </form>

      {error && (
        <div className="flex items-start gap-2.5 text-red-200 bg-red-950/50 border border-red-800/60 py-4 px-5 rounded-2xl max-w-xl mx-auto mb-8 text-sm">
          <AlertCircle className="w-5 h-5 text-red-400 shrink-0 mt-0.5" />
          <span>{error}</span>
        </div>
      )}

      {/* Notificación instantánea de cambio de estado */}
      {statusNotice && (
        <div
          className="max-w-xl mx-auto mb-6 px-4 py-3 rounded-2xl border bg-emerald-950/75 border-emerald-500/50 text-emerald-200 text-xs sm:text-sm font-semibold flex items-center justify-center gap-2 shadow-lg animate-in fade-in slide-in-from-top-2"
        >
          <Radio className="w-4 h-4 text-emerald-400 animate-pulse shrink-0" />
          <span>{statusNotice}</span>
        </div>
      )}

      {/* Order Status Result */}
      {order && (
        <div
          className="p-6 sm:p-8 rounded-3xl shadow-2xl animate-in fade-in slide-in-from-bottom-4 duration-500 border"
          style={{
            backgroundColor: 'var(--store-card-bg, #1f1712)',
            borderColor: isCancelled
              ? 'rgba(239, 68, 68, 0.45)'
              : `color-mix(in srgb, ${primaryColor} 25%, var(--store-border, #4d3a2b))`
          }}
        >
          {/* Encabezado del pedido */}
          <div
            className="flex flex-col sm:flex-row justify-between items-start sm:items-center mb-8 pb-6 border-b gap-4"
            style={{ borderColor: 'var(--store-border, #382b21)' }}
          >
            <div>
              <div className="flex items-center gap-2 mb-1">
                <p
                  className="text-xs font-semibold uppercase tracking-wider"
                  style={{ color: 'var(--store-text-muted, #8c6f59)' }}
                >
                  Número de Comanda
                </p>
                {!isCancelled && order.status !== 'completed' && (
                  <span
                    className={`inline-flex items-center gap-1 text-[10px] px-2 py-0.5 rounded-full font-semibold border ${
                      liveConnected
                        ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/35'
                        : 'bg-amber-500/15 text-amber-300 border-amber-500/35'
                    }`}
                  >
                    <span
                      className={`w-1.5 h-1.5 rounded-full ${
                        liveConnected ? 'bg-emerald-400 animate-pulse' : 'bg-amber-400 animate-ping'
                      }`}
                    />
                    {liveConnected ? 'En vivo' : 'Conectando...'}
                  </span>
                )}
              </div>

              <div className="flex items-center gap-2.5">
                <p className="font-rustic font-bold text-2xl sm:text-3xl text-white font-mono">
                  #{order.short_code}
                </p>
                <button
                  type="button"
                  onClick={handleCopyShortCode}
                  className="inline-flex items-center gap-1 text-[11px] px-2.5 py-1 rounded-lg bg-white/5 hover:bg-white/10 border border-white/10 text-[color:var(--store-text-soft)] hover:text-white transition-colors"
                  title="Copiar código"
                >
                  {copiedCode ? (
                    <>
                      <Check className="w-3 h-3 text-emerald-400" />
                      <span className="text-emerald-300">Copiado</span>
                    </>
                  ) : (
                    <>
                      <Copy className="w-3 h-3" />
                      <span>Copiar</span>
                    </>
                  )}
                </button>
              </div>

              <div className="mt-1.5 space-y-0.5 text-xs" style={{ color: 'var(--store-text-muted, #bfa38c)' }}>
                {order.guest_name && <p>Cliente: <strong className="text-white/90">{order.guest_name}</strong></p>}
                <p>
                  Ingresado:{' '}
                  {new Date(order.created_at).toLocaleString('es-AR', {
                    day: '2-digit',
                    month: '2-digit',
                    hour: '2-digit',
                    minute: '2-digit'
                  })}{' '}
                  hs
                </p>
              </div>
            </div>

            <div className="text-left sm:text-right">
              <p
                className="text-xs font-semibold uppercase tracking-wider mb-1"
                style={{ color: 'var(--store-text-muted, #8c6f59)' }}
              >
                Total del Pedido
              </p>
              <p className="font-rustic font-bold text-2xl sm:text-3xl" style={{ color: primaryColor }}>
                ${Number(order.total_amount).toLocaleString('es-AR')}
              </p>
              <span className="text-xs block mt-0.5" style={{ color: 'var(--store-text-muted, #a88a70)' }}>
                {order.delivery_type === 'delivery'
                  ? '🛵 Envío a domicilio'
                  : order.delivery_type === 'dine_in'
                    ? '🍽️ Salón / Mesa'
                    : '🏪 Retiro en local'}
              </span>
            </div>
          </div>

          {/* Estado Cancelado o Línea de Tiempo */}
          {isCancelled ? (
            <div className="mb-8 p-6 rounded-2xl bg-red-950/45 border border-red-500/40 text-center space-y-2">
              <XCircle className="w-11 h-11 text-red-400 mx-auto" />
              <h3 className="font-rustic font-bold text-xl text-red-200">Pedido Cancelado</h3>
              <p className="text-xs sm:text-sm text-red-200/80 max-w-md mx-auto">
                Esta comanda fue cancelada desde el local. Si tenés dudas o querés realizar un nuevo pedido, comunicate directamente con el comercio.
              </p>
            </div>
          ) : (
            <div className="mb-10">
              <div className="flex items-center justify-between mb-6 gap-2">
                <div>
                  <h3 className="font-rustic font-bold text-lg text-white">Estado en Tiempo Real</h3>
                  {lastUpdatedAt && (
                    <p className="text-[11px] text-[color:var(--store-text-faint)]">
                      Última verificación:{' '}
                      {lastUpdatedAt.toLocaleTimeString('es-AR', {
                        hour: '2-digit',
                        minute: '2-digit',
                        second: '2-digit'
                      })}
                    </p>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => fetchOrder(order.id, true)}
                  disabled={refreshing}
                  className="text-xs text-[color:var(--store-text-muted)] hover:text-white flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-[color:var(--store-border)] hover:bg-white/5 transition-colors disabled:opacity-50"
                  title="Actualizar estado"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
                  <span>Actualizar</span>
                </button>
              </div>

              <div className="relative pl-2">
                {/* Timeline vertical line */}
                <div
                  className="absolute left-7 top-6 bottom-6 w-0.5"
                  style={{ backgroundColor: 'var(--store-border, #382b21)' }}
                />

                <div className="space-y-7 relative">
                  {steps.map((step, idx) => {
                    const isActive = currentStepIndex >= idx
                    const isCurrent = order.status === step.key
                    const StepIcon = step.icon

                    return (
                      <div
                        key={step.key}
                        className={`flex items-start gap-4 transition-all duration-300 ${
                          isActive ? 'opacity-100' : 'opacity-35'
                        }`}
                      >
                        <div
                          className={`w-11 h-11 rounded-full flex items-center justify-center z-10 transition-all duration-500 shadow-md shrink-0 ${
                            isCurrent ? 'text-[#151210] ring-4 scale-110 font-bold' : 'border'
                          }`}
                          style={
                            isCurrent
                              ? {
                                  backgroundColor: primaryColor,
                                  boxShadow: `0 0 18px ${primaryColor}50`
                                }
                              : isActive
                                ? {
                                    backgroundColor: `${primaryColor}20`,
                                    color: primaryColor,
                                    borderColor: `${primaryColor}55`
                                  }
                                : {
                                    backgroundColor: 'var(--store-subtle-bg, #241a14)',
                                    borderColor: 'var(--store-border, #382b21)',
                                    color: 'var(--store-text-muted, #7a6452)'
                                  }
                          }
                        >
                          <StepIcon className="w-5 h-5" />
                        </div>

                        <div className="pt-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <h4
                              className="font-rustic font-bold text-white"
                              style={isCurrent ? { color: primaryColor, fontSize: '1.125rem' } : undefined}
                            >
                              {step.text}
                            </h4>
                            {isCurrent && (
                              <span
                                className="text-[10px] text-[#151210] px-2 py-0.5 rounded-full font-bold uppercase tracking-wider"
                                style={{ backgroundColor: primaryColor }}
                              >
                                Actual
                              </span>
                            )}
                          </div>
                          <p className="text-xs mt-1 leading-relaxed" style={{ color: 'var(--store-text-muted, #a88a70)' }}>
                            {step.desc}
                          </p>
                        </div>
                      </div>
                    )
                  })}
                </div>
              </div>
            </div>
          )}

          {/* Aclaraciones */}
          {order.notes && (
            <div className="mb-6 px-4 py-3 rounded-xl bg-amber-500/10 border border-amber-500/25 text-xs text-amber-200">
              <strong>Aclaración enviada:</strong> {order.notes}
            </div>
          )}

          {/* Items Summary */}
          {order.order_items && order.order_items.length > 0 && (
            <div
              className="rounded-2xl p-5 border"
              style={{
                backgroundColor: 'var(--store-subtle-bg, #17120e)',
                borderColor: 'var(--store-border, #382b21)'
              }}
            >
              <h3 className="font-rustic font-bold text-white text-sm mb-3 flex items-center gap-2">
                <Utensils className="w-4 h-4" style={{ color: primaryColor }} />
                Detalle de los Platos
              </h3>
              <ul
                className="space-y-2 text-sm divide-y"
                style={{ borderColor: 'var(--store-border, #2a1e16)' }}
              >
                {order.order_items.map((item, i) => (
                  <li
                    key={i}
                    className="pt-2 first:pt-0 flex justify-between items-center text-[color:var(--store-text-soft)]"
                  >
                    <span>
                      <strong className="text-white font-semibold mr-2">{item.quantity}x</strong>
                      {item.products?.name || 'Plato artesanal'}
                    </span>
                    {item.unit_price > 0 && (
                      <span className="text-xs font-mono" style={{ color: 'var(--store-text-muted, #8c6f59)' }}>
                        ${(item.quantity * item.unit_price).toLocaleString('es-AR')}
                      </span>
                    )}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}
    </div>
  )
}
