import { describe, expect, it } from 'vitest'
import { aliyunPresign, tencentPresign } from '../src/media/asset-oss.ts'

describe('对象存储外链签名', () => {
  it('阿里云 OSS 预签名包含 AK、过期与签名', () => {
    const url = new URL(aliyunPresign({
      region: 'cn-hangzhou', bucket: 'demo', endpoint: 'https://oss-cn-hangzhou.aliyuncs.com',
      prefix: 'drama-assets/', accessKeyId: 'AKID', secretAccessKey: 'SECRET', securityToken: '',
    }, 'drama-assets/p1/a.png', 600))
    expect(url.host).toBe('demo.oss-cn-hangzhou.aliyuncs.com')
    expect(url.pathname).toBe('/drama-assets/p1/a.png')
    expect(url.searchParams.get('OSSAccessKeyId')).toBe('AKID')
    expect(Number(url.searchParams.get('Expires'))).toBeGreaterThan(Math.floor(Date.now() / 1000))
    expect(url.searchParams.get('Signature')).toBeTruthy()
  })

  it('腾讯云 COS 预签名包含 v5 参数', () => {
    const url = new URL(tencentPresign({
      region: 'ap-guangzhou', bucket: 'demo-1250000000', prefix: 'drama-assets/',
      secretId: 'SID', secretKey: 'SKEY', sessionToken: '',
    }, 'drama-assets/p1/a.png', 600))
    expect(url.host).toBe('demo-1250000000.cos.ap-guangzhou.myqcloud.com')
    expect(url.searchParams.get('q-sign-algorithm')).toBe('sha1')
    expect(url.searchParams.get('q-ak')).toBe('SID')
    expect(url.searchParams.get('q-signature')).toMatch(/^[0-9a-f]{40}$/)
  })
})
