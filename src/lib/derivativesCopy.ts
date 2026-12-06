export function formatDivergenceCodeLabel(code: string | null | undefined, isVi: boolean): string {
  switch (code) {
    case 'NEW_LONGS_BUILDUP':
      return isVi ? 'Mở mới vị thế Long' : 'New Longs Build-up';
    case 'SHORT_COVERING_SQUEEZE':
      return isVi ? 'Ép đóng vị thế Short' : 'Short Covering Squeeze';
    case 'NEW_SHORTS_PRESSURE':
      return isVi ? 'Áp lực mở mới Short' : 'New Shorts Pressure';
    case 'LONG_LIQUIDATION_FLUSH':
      return isVi ? 'Quét thanh lý Long' : 'Long Liquidation Flush';
    default:
      return isVi ? 'Trạng thái cân bằng' : 'Balanced State';
  }
}

export function formatFreshnessStatusLabel(status: string | null | undefined, isVi: boolean): string {
  switch (status) {
    case 'live':
      return isVi ? 'Trực tiếp' : 'Live';
    case 'delayed':
      return isVi ? 'Trễ nhẹ' : 'Delayed';
    case 'degraded':
      return isVi ? 'Gián đoạn' : 'Degraded';
    case 'simulated':
      return isVi ? 'Mô phỏng' : 'Simulated';
    case 'unavailable':
    default:
      return isVi ? 'Chưa kết nối' : 'Unavailable';
  }
}
