require('dotenv').config();
const express = require('express');
const axios = require('axios');
const cors = require('cors');

const app = express();
const PORT = process.env.PORT || 3000;

// Configuração do CORS para permitir requisições do frontend
app.use(cors());
app.use(express.json());

// Variáveis de ambiente (crie um arquivo .env)
const CLIENT_ID = process.env.MELI_CLIENT_ID;
const CLIENT_SECRET = process.env.MELI_CLIENT_SECRET;
const REDIRECT_URI = process.env.MELI_REDIRECT_URI || 'http://localhost:3000/auth/callback';

// Armazenamento temporário do token (em produção, use um banco de dados)
let currentAccessToken = null;
let currentRefreshToken = null;

/**
 * Rota inicial: Gera a URL de autorização para o vendedor autenticar.
 * O vendedor precisa acessar essa URL no navegador para dar permissão ao app.
 */
app.get('/auth/login', (req, res) => {
    const authUrl = `https://auth.mercadolivre.com.br/authorization?response_type=code&client_id=${CLIENT_ID}&redirect_uri=${REDIRECT_URI}`;
    res.redirect(authUrl);
});

/**
 * Rota de callback: O Mercado Livre redireciona para cá após a autenticação.
 * Aqui trocamos o 'code' pelo access_token e refresh_token.
 */
app.get('/auth/callback', async (req, res) => {
    const { code } = req.query;
    if (!code) {
        return res.status(400).send('Código de autorização não encontrado.');
    }

    try {
        const response = await axios.post('https://api.mercadolibre.com/oauth/token', null, {
            params: {
                grant_type: 'authorization_code',
                client_id: CLIENT_ID,
                client_secret: CLIENT_SECRET,
                code: code,
                redirect_uri: REDIRECT_URI
            }
        });

        currentAccessToken = response.data.access_token;
        currentRefreshToken = response.data.refresh_token;

        res.send('Autenticação realizada com sucesso! Agora você pode fechar esta aba e acessar o dashboard.');
    } catch (error) {
        console.error('Erro ao obter token:', error.response?.data || error.message);
        res.status(500).send('Erro na autenticação com o Mercado Livre.');
    }
});

/**
 * Função para renovar o access_token usando o refresh_token.
 */
async function refreshAccessToken() {
    if (!currentRefreshToken) throw new Error('Nenhum refresh token disponível.');

    const response = await axios.post('https://api.mercadolibre.com/oauth/token', null, {
        params: {
            grant_type: 'refresh_token',
            client_id: CLIENT_ID,
            client_secret: CLIENT_SECRET,
            refresh_token: currentRefreshToken
        }
    });

    currentAccessToken = response.data.access_token;
    currentRefreshToken = response.data.refresh_token;
    return currentAccessToken;
}

/**
 * Middleware para garantir que o token está válido antes de cada chamada à API.
 */
async function ensureValidToken() {
    if (!currentAccessToken) {
        throw new Error('Usuário não autenticado. Acesse /auth/login primeiro.');
    }
    // Aqui poderíamos verificar a expiração do token (ex: decodificando o JWT)
    // Por simplicidade, vamos apenas tentar usar e se falhar, renovamos.
    return currentAccessToken;
}

/**
 * Rota que retorna os dados das vendas para o frontend.
 * Endpoint: GET /api/sales
 */
app.get('/api/sales', async (req, res) => {
    try {
        // Garante que temos um token válido
        let token = await ensureValidToken();

        // Busca os pedidos do vendedor autenticado
        let ordersResponse;
        try {
            ordersResponse = await axios.get('https://api.mercadolibre.com/orders/search', {
                headers: { Authorization: `Bearer ${token}` },
                params: {
                    seller: 'me', // 'me' representa o vendedor autenticado
                    sort: 'date_desc',
                    limit: 100    // Ajuste conforme necessário
                }
            });
        } catch (error) {
            // Se o token expirou (401), tenta renovar e refaz a requisição
            if (error.response && error.response.status === 401) {
                console.log('Token expirado, renovando...');
                token = await refreshAccessToken();
                ordersResponse = await axios.get('https://api.mercadolibre.com/orders/search', {
                    headers: { Authorization: `Bearer ${token}` },
                    params: {
                        seller: 'me',
                        sort: 'date_desc',
                        limit: 100
                    }
                });
            } else {
                throw error;
            }
        }

        const orders = ordersResponse.data.results || [];

        // Mapeia os dados para o formato esperado pelo frontend
        const formattedOrders = orders.map(order => {
            // Calcula o status principal (entrada, enviado, entregue, devolvido)
            let statusKey = 'entered'; // Padrão: aguardando envio
            const orderStatus = order.status || '';
            const shippingStatus = order.shipping?.status || '';

            if (orderStatus === 'paid' || orderStatus === 'confirmed') {
                if (shippingStatus === 'shipped') statusKey = 'shipped';
                else if (shippingStatus === 'delivered') statusKey = 'delivered';
                else statusKey = 'entered';
            } else if (orderStatus === 'cancelled' || orderStatus === 'refunded') {
                statusKey = 'returned';
            } else if (orderStatus === 'delivered') {
                statusKey = 'delivered';
            }

            // Extrai informações do primeiro item do pedido (para simplificar)
            const firstItem = order.order_items?.[0]?.item || {};
            const totalAmount = order.total_amount || 0;

            return {
                id: order.id,
                product: firstItem.title || 'Produto sem título',
                customer: order.buyer?.nickname || 'Cliente',
                date: new Date(order.date_created).toLocaleDateString('pt-BR'),
                amount: totalAmount,
                status: statusKey,
                rawStatus: orderStatus,
                shippingStatus: shippingStatus
            };
        });

        res.json({
            success: true,
            orders: formattedOrders,
            total: formattedOrders.length
        });

    } catch (error) {
        console.error('Erro ao buscar vendas:', error.response?.data || error.message);
        res.status(500).json({
            success: false,
            message: 'Erro ao carregar os dados. Verifique a autenticação.',
            error: error.message
        });
    }
});

/**
 * Rota para verificar o status da autenticação.
 */
app.get('/api/auth/status', (req, res) => {
    res.json({
        authenticated: !!currentAccessToken,
        hasRefreshToken: !!currentRefreshToken
    });
});

// Inicia o servidor
app.listen(PORT, () => {
    console.log(`✅ Backend rodando em http://localhost:${PORT}`);
    console.log(`🔑 Para autenticar, acesse: http://localhost:${PORT}/auth/login`);
});
const path = require('path');
app.use(express.static(path.join(__dirname, 'public')));