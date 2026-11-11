import axios from 'axios'
import { installAdminInterceptors } from './admin'
import { installPersonaInterceptor } from './persona'

export const api = axios.create({
  baseURL: '/api',
  timeout: 15_000,
})

installAdminInterceptors(api)
installPersonaInterceptor(api)
