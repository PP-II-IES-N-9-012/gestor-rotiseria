import type { OrderStatus } from './api'

export interface ExportableOrder {
  id: string
  created_at: string
  guest_name?: string | null
  guest_phone?: string | null
  guest_address?: string | null
  delivery_type?: string | null
  payment_method?: string | null
  status?: OrderStatus | string | null
  total_amount?: number | string | null
  notes?: string | null
  order_items?: Array<{
    quantity: number
    unit_price?: number
    products?: { name?: string } | null
  }>
}

const STATUS_LABELS: Record<string, string> = {
  pending: 'Pendiente',
  preparing: 'En preparación',
  ready: 'Listo',
  delivering: 'En camino',
  completed: 'Entregado',
  cancelled: 'Cancelado'
}

const DELIVERY_LABELS: Record<string, string> = {
  delivery: 'Envío a domicilio',
  local_pickup: 'Retiro en local',
  dine_in: 'Salón / Mesa'
}

export function formatPaymentMethodLabel(method?: string | null): string {
  const pm = (method || '').toLowerCase().trim()
  if (pm === 'cash' || pm === 'efectivo') return 'Efectivo'
  if (pm === 'transfer' || pm === 'transferencia') return 'Transferencia'
  if (pm === 'mercadopago' || pm === 'mp' || pm === 'qr') return 'Mercado Pago / QR'
  if (pm === 'card' || pm === 'tarjeta' || pm === 'debit' || pm === 'credit') return 'Tarjeta'
  return pm ? pm.toUpperCase() : 'Sin especificar'
}

function formatItemsSummary(order: ExportableOrder): string {
  if (!Array.isArray(order.order_items) || order.order_items.length === 0) return ''
  return order.order_items
    .map((it) => `${it.quantity}x ${it.products?.name || 'Plato'}`)
    .join(' | ')
}

function escapeCsvCell(value: unknown): string {
  const str = String(value ?? '').replace(/\r?\n/g, ' ')
  // Mitigar inyección de fórmulas en Excel (=, +, -, @)
  const safe = /^[=+\-@]/.test(str) ? `'${str}` : str
  if (safe.includes(';') || safe.includes('"') || safe.includes(',')) {
    return `"${safe.replace(/"/g, '""')}"`
  }
  return safe
}

function escapeXml(value: unknown): string {
  const str = String(value ?? '').replace(/\r?\n/g, ' ')
  const safe = /^[=+\-@]/.test(str) ? `'${str}` : str
  return safe
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;')
}

function triggerFileDownload(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  document.body.appendChild(link)
  link.click()
  document.body.removeChild(link)
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

function sanitizeFileSlug(raw: string): string {
  return raw
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '') || 'comercio'
}

const HEADERS = [
  'Código Comanda',
  'ID Completo',
  'Fecha',
  'Hora',
  'Cliente',
  'Teléfono',
  'Dirección',
  'Modalidad',
  'Medio de Pago',
  'Estado',
  'Detalle de Platos',
  'Notas Cocina',
  'Total ($)'
]

function orderToRow(order: ExportableOrder): (string | number)[] {
  const d = new Date(order.created_at)
  const validDate = !isNaN(d.getTime())
  const dateStr = validDate
    ? d.toLocaleDateString('es-AR', { day: '2-digit', month: '2-digit', year: 'numeric' })
    : ''
  const timeStr = validDate
    ? d.toLocaleTimeString('es-AR', { hour: '2-digit', minute: '2-digit' })
    : ''

  return [
    `#${String(order.id || '').split('-')[0].toUpperCase()}`,
    order.id || '',
    dateStr,
    timeStr,
    order.guest_name || 'Cliente Mostrador',
    order.guest_phone || '',
    order.guest_address || '',
    DELIVERY_LABELS[order.delivery_type || ''] || order.delivery_type || 'Retiro en local',
    formatPaymentMethodLabel(order.payment_method),
    STATUS_LABELS[order.status || ''] || order.status || 'Pendiente',
    formatItemsSummary(order),
    order.notes || '',
    Number(order.total_amount || 0)
  ]
}

/**
 * Descarga un archivo CSV (UTF-8 con BOM y delimitador ';' para apertura directa en Excel Argentina).
 */
export function downloadOrdersBackupCsv(
  orders: ExportableOrder[],
  storeName: string,
  periodTag: string
) {
  const rows = orders.map(orderToRow)
  const activeOrders = orders.filter((o) => o.status !== 'cancelled')
  const totalAmount = activeOrders.reduce((acc, o) => acc + (Number(o.total_amount) || 0), 0)

  const lines: string[] = [
    HEADERS.map(escapeCsvCell).join(';'),
    ...rows.map((r) => r.map(escapeCsvCell).join(';')),
    '',
    [
      'RESUMEN BACKUP',
      `Comercio: ${storeName}`,
      `Período: ${periodTag}`,
      `Total Registros: ${orders.length}`,
      `Activos: ${activeOrders.length}`,
      `Cancelados: ${orders.length - activeOrders.length}`,
      '', '', '', '', '',
      'TOTAL FACTURADO ($)',
      totalAmount
    ].map(escapeCsvCell).join(';')
  ]

  // BOM UTF-8 (\uFEFF) para que Excel reconozca acentos y ñ correctamente
  const csvContent = '\uFEFF' + lines.join('\r\n')
  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' })
  const filename = `backup_pedidos_${sanitizeFileSlug(storeName)}_${sanitizeFileSlug(periodTag)}.csv`
  triggerFileDownload(blob, filename)
}

/**
 * Descarga un archivo Excel nativo (.xls SpreadsheetML XML) compatible con Microsoft Excel y LibreOffice Calc.
 */
export function downloadOrdersBackupExcel(
  orders: ExportableOrder[],
  storeName: string,
  periodTag: string
) {
  const rows = orders.map(orderToRow)
  const activeOrders = orders.filter((o) => o.status !== 'cancelled')
  const totalAmount = activeOrders.reduce((acc, o) => acc + (Number(o.total_amount) || 0), 0)

  const headerCells = HEADERS.map(
    (h) => `<Cell ss:StyleID="Header"><Data ss:Type="String">${escapeXml(h)}</Data></Cell>`
  ).join('')

  const dataRowsXml = rows
    .map((row) => {
      const cells = row
        .map((val, idx) => {
          const isAmount = idx === row.length - 1
          if (isAmount) {
            return `<Cell ss:StyleID="Currency"><Data ss:Type="Number">${Number(val) || 0}</Data></Cell>`
          }
          return `<Cell><Data ss:Type="String">${escapeXml(val)}</Data></Cell>`
        })
        .join('')
      return `<Row>${cells}</Row>`
    })
    .join('\n')

  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<?mso-application progid="Excel.Sheet"?>
<Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet"
 xmlns:o="urn:schemas-microsoft-com:office:office"
 xmlns:x="urn:schemas-microsoft-com:office:excel"
 xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet">
  <Styles>
    <Style ss:ID="Default" ss:Name="Normal">
      <Font ss:FontName="Calibri" ss:Size="10"/>
    </Style>
    <Style ss:ID="Header">
      <Font ss:FontName="Calibri" ss:Size="10" ss:Bold="1" ss:Color="#FFFFFF"/>
      <Interior ss:Color="#1F2937" ss:Pattern="Solid"/>
    </Style>
    <Style ss:ID="Currency">
      <NumberFormat ss:Format="&quot;$&quot;#,##0.00"/>
    </Style>
    <Style ss:ID="Summary">
      <Font ss:FontName="Calibri" ss:Size="10" ss:Bold="1"/>
      <Interior ss:Color="#F3F4F6" ss:Pattern="Solid"/>
    </Style>
    <Style ss:ID="SummaryCurrency">
      <Font ss:FontName="Calibri" ss:Size="10" ss:Bold="1"/>
      <Interior ss:Color="#F3F4F6" ss:Pattern="Solid"/>
      <NumberFormat ss:Format="&quot;$&quot;#,##0.00"/>
    </Style>
  </Styles>
  <Worksheet ss:Name="Pedidos">
    <Table>
      <Column ss:Width="95"/>
      <Column ss:Width="210"/>
      <Column ss:Width="75"/>
      <Column ss:Width="55"/>
      <Column ss:Width="140"/>
      <Column ss:Width="110"/>
      <Column ss:Width="160"/>
      <Column ss:Width="110"/>
      <Column ss:Width="120"/>
      <Column ss:Width="100"/>
      <Column ss:Width="240"/>
      <Column ss:Width="160"/>
      <Column ss:Width="95"/>
      <Row>${headerCells}</Row>
      ${dataRowsXml}
      <Row/>
      <Row>
        <Cell ss:StyleID="Summary"><Data ss:Type="String">RESUMEN</Data></Cell>
        <Cell ss:StyleID="Summary"><Data ss:Type="String">${escapeXml(storeName)} (${escapeXml(periodTag)})</Data></Cell>
        <Cell ss:StyleID="Summary"><Data ss:Type="String">Registros: ${orders.length}</Data></Cell>
        <Cell ss:StyleID="Summary"><Data ss:Type="String">Activos: ${activeOrders.length}</Data></Cell>
        <Cell ss:StyleID="Summary"><Data ss:Type="String">Cancelados: ${orders.length - activeOrders.length}</Data></Cell>
        <Cell ss:StyleID="Summary"/><Cell ss:StyleID="Summary"/><Cell ss:StyleID="Summary"/><Cell ss:StyleID="Summary"/><Cell ss:StyleID="Summary"/><Cell ss:StyleID="Summary"/>
        <Cell ss:StyleID="Summary"><Data ss:Type="String">TOTAL FACTURADO</Data></Cell>
        <Cell ss:StyleID="SummaryCurrency"><Data ss:Type="Number">${totalAmount}</Data></Cell>
      </Row>
    </Table>
  </Worksheet>
</Workbook>`

  const blob = new Blob([xml], { type: 'application/vnd.ms-excel;charset=utf-8;' })
  const filename = `backup_pedidos_${sanitizeFileSlug(storeName)}_${sanitizeFileSlug(periodTag)}.xls`
  triggerFileDownload(blob, filename)
}
