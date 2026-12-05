/** Platform Web currency formatting for account balances; source amounts retain decimal precision. */
import { Big } from 'big.js'

/**
 * Format a balance using Platform Web's two-decimal and sub-cent display rules.
 * @param amount - validated decimal balance string.
 * @param symbol - currency symbol.
 * @returns signed currency text with grouped digits.
 */
export function formatBalance(amount: string, symbol: '¥' | '$'): string {
  const value = new Big(amount)
  if (value.eq(0)) return `${symbol}0.00`
  if (value.lt(0)) return `-${symbol}${value.gt(-0.01) ? '0.01' : addCommas(value.abs().toFixed(2))}`
  if (value.lt('0.01')) return `<${symbol}0.01`
  return `${symbol}${addCommas(value.round(2, Big.roundDown).toFixed(2))}`
}

function addCommas(value: string): string {
  const [integer, fraction] = value.split('.')
  return `${Number(integer).toLocaleString()}.${fraction}`
}

/**
 * Format an AWcoin balance without a currency symbol; upstream reports whole coins.
 * @param amount - finite AWcoin integer or decimal.
 * @returns grouped digits with at most two fraction digits.
 */
export function formatAwcoin(amount: number): string {
  const value = new Big(amount)
  const [integer, fraction = '00'] = value.round(2, Big.roundDown).toFixed(2).split('.')
  const grouped = Number(integer).toLocaleString('en-US')
  return fraction === '00' ? grouped : `${grouped}.${fraction.replace(/0$/, '')}`
}
