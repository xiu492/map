// app.js - 地理探索游戏网页版核心逻辑
class TreasureHuntGame {
    constructor() {
        this.currentLocation = null;   // [纬度, 经度]
        this.targetLocation = null;    // [纬度, 经度]
        this.targetId = 1;
        this.currentCheckinRadius = 0; // 当前目标的签到半径
        this.history = [];
        this.watchId = null;
        
        // 新增：设备朝向相关状态
        this.deviceHeading = 0;        // 设备朝向角度 (0-360度，0=北)
        this.isCompassAvailable = false; // 是否支持设备罗盘
        this.orientationPermissionRequested = false; // 是否已请求权限
        
        // 游戏配置
        this.config = {
            SEARCH_RADIUS: 500,     // 目标生成半径 (米)
            MIN_CHECKIN_RADIUS: 50,  // 最小签到半径 (米)
            MAX_CHECKIN_RADIUS: 500, // 最大签到半径 (米)
            REACH_DISTANCE: 10,     // 到达目标的距离阈值 (米)
            HISTORY_KEY: 'treasureHuntHistory'
        };
        
        this.init();
    }
    
    /**
     * 初始化游戏
     */
    init() {
        // 绑定DOM元素
        this.elements = {
            statusText: document.getElementById('statusText'),
            targetId: document.getElementById('targetId'),
            distanceText: document.getElementById('distanceText'),
            checkinRadiusText: document.getElementById('checkinRadiusText'),
            coordinatesText: document.getElementById('coordinatesText'),
            compassCanvas: document.getElementById('compassCanvas'),
            newTargetBtn: document.getElementById('newTargetBtn'),
            checkInBtn: document.getElementById('checkInBtn'),
            historyBtn: document.getElementById('historyBtn'),
            logContainer: document.getElementById('logContainer'),
            historyModal: document.getElementById('historyModal'),
            historyList: document.getElementById('historyList'),
            clearHistoryBtn: document.getElementById('clearHistoryBtn'),
            closeModal: document.querySelector('.close-modal')
        };
        
        // 加载历史记录
        this.loadHistory();
        
        // 绑定事件
        this.bindEvents();
        
        // 启动GPS
        this.startGPS();
        
        // 启动设备朝向监听
        this.startCompass();
        
        // 绘制初始罗盘
        this.drawCompass();
        
        // 生成第一个目标
        setTimeout(() => this.generateNewTarget(), 1000);
        
        this.addLog('游戏初始化完成。等待定位...');
    }
    
    /**
     * 绑定事件监听器
     */
    bindEvents() {
        this.elements.newTargetBtn.addEventListener('click', () => this.generateNewTarget());
        this.elements.checkInBtn.addEventListener('click', () => this.checkIn());
        this.elements.historyBtn.addEventListener('click', () => this.showHistory());
        this.elements.closeModal.addEventListener('click', () => this.hideHistory());
        this.elements.clearHistoryBtn.addEventListener('click', () => this.clearHistory());
        
        // 点击模态框外部关闭
        window.addEventListener('click', (event) => {
            if (event.target === this.elements.historyModal) {
                this.hideHistory();
            }
        });
        
        // 监听设备朝向变化
        window.addEventListener('deviceorientation', (event) => this.handleOrientation(event));
    }
    
    /**
     * 启动GPS定位
     */
    startGPS() {
        if (!navigator.geolocation) {
            this.updateStatus('浏览器不支持地理定位', 'error');
            return;
        }
        
        // 获取一次当前位置
        navigator.geolocation.getCurrentPosition(
            (position) => this.onLocationUpdate(position),
            (error) => this.onLocationError(error),
            { enableHighAccuracy: true, timeout: 10000, maximumAge: 0 }
        );
        
        // 持续监听位置变化
        this.watchId = navigator.geolocation.watchPosition(
            (position) => this.onLocationUpdate(position),
            (error) => this.onLocationError(error),
            { enableHighAccuracy: true, maximumAge: 3000 }
        );
    }
    
    /**
     * 启动设备罗盘（朝向传感器）
     */
    startCompass() {
        // 检查是否支持设备朝向API
        if (!('DeviceOrientationEvent' in window)) {
            this.addLog('设备不支持电子罗盘，将使用固定指北模式', 'warning');
            return;
        }
        
        // iOS 13+ 需要请求权限
        if (typeof DeviceOrientationEvent.requestPermission === 'function') {
            // 显示权限请求提示
            this.elements.statusText.textContent = '点击任意位置授权访问设备朝向...';
            this.elements.statusText.className = 'value status-warning';
            
            const requestPermission = () => {
                DeviceOrientationEvent.requestPermission()
                    .then(permissionState => {
                        if (permissionState === 'granted') {
                            this.isCompassAvailable = true;
                            this.addLog('设备朝向权限已授予');
                            // 权限授予后需要重新添加监听器
                            window.addEventListener('deviceorientation', (event) => this.handleOrientation(event));
                        } else {
                            this.addLog('设备朝向权限被拒绝，将使用固定指北模式', 'warning');
                        }
                    })
                    .catch(error => {
                        console.error('请求朝向权限失败:', error);
                        this.addLog('请求朝向权限失败', 'error');
                    });
                
                // 移除一次性点击监听
                document.removeEventListener('click', requestPermission);
            };
            
            // 用户点击后请求权限
            document.addEventListener('click', requestPermission, { once: true });
        } else {
            // 非iOS设备，直接使用
            this.isCompassAvailable = true;
        }
    }
    
    /**
     * 处理设备朝向变化
     * @param {DeviceOrientationEvent} event - 设备朝向事件
     */
    handleOrientation(event) {
        // 检查是否支持罗盘功能
        if (!this.isCompassAvailable) {
            return;
        }
        
        // 获取设备朝向角度（相对于真北方向）
        // 注意：不同浏览器和设备可能有不同的坐标系
        let heading = null;
        
        if (event.alpha !== null) {
            // 标准设备朝向API
            heading = event.alpha; // 绕Z轴旋转角度（0-360度）
        } else if (event.webkitCompassHeading !== undefined) {
            // WebKit浏览器（如Safari）
            heading = event.webkitCompassHeading;
        }
        
        if (heading !== null) {
            // 更新设备朝向
            this.deviceHeading = heading;
            
            // 如果有目标位置，更新导航信息
            if (this.targetLocation && this.currentLocation) {
                this.updateNavigation();
            }
            
            // 调试信息
            if (this.debugMode) {
                this.addLog(`设备朝向: ${heading.toFixed(1)}°`);
            }
        }
    }
    
    /**
     * 位置更新处理
     * @param {GeolocationPosition} position - 位置信息
     */
    onLocationUpdate(position) {
        const lat = position.coords.latitude;
        const lng = position.coords.longitude;
        const accuracy = position.coords.accuracy;
        
        this.currentLocation = [lat, lng];
        
        // 更新状态显示
        this.elements.statusText.textContent = `已定位 (精度: ±${Math.round(accuracy)}米)`;
        this.elements.statusText.className = 'value status-good';
        
        // 更新坐标显示
        this.elements.coordinatesText.textContent = `${lat.toFixed(5)}, ${lng.toFixed(5)}`;
        
        // 如果已有目标，则更新导航信息
        if (this.targetLocation) {
            this.updateNavigation();
        } else {
            // 首次定位后生成目标
            this.generateNewTarget();
        }
        
        this.addLog(`位置更新: ${lat.toFixed(5)}, ${lng.toFixed(5)}`);
    }
    
    /**
     * 定位错误处理
     * @param {GeolocationPositionError} error - 错误信息
     */
    onLocationError(error) {
        let message = '定位失败: ';
        switch(error.code) {
            case error.PERMISSION_DENIED:
                message += '用户拒绝了定位请求。请检查浏览器设置。';
                break;
            case error.POSITION_UNAVAILABLE:
                message += '位置信息不可用。';
                break;
            case error.TIMEOUT:
                message += '定位请求超时。';
                break;
            default:
                message += '未知错误。';
        }
        
        this.updateStatus(message, 'error');
        this.addLog(`定位错误: ${message}`);
        
        // 模拟位置用于测试
        this.currentLocation = [31.2304, 121.4737]; // 上海坐标
        this.updateStatus('使用模拟位置 (上海)', 'warning');
    }
    
    /**
     * 计算两点间的距离和方位角
     * @param {number} lat1 - 起点纬度
     * @param {number} lon1 - 起点经度
     * @param {number} lat2 - 终点纬度
     * @param {number} lon2 - 终点经度
     * @returns {Object} 包含距离和方位角的对象
     */
    calculateDistanceAndBearing(lat1, lon1, lat2, lon2) {
        const R = 6371000; // 地球半径 (米)
        
        // 转换为弧度
        const φ1 = lat1 * Math.PI / 180;
        const φ2 = lat2 * Math.PI / 180;
        const Δφ = (lat2 - lat1) * Math.PI / 180;
        const Δλ = (lon2 - lon1) * Math.PI / 180;
        
        // 使用Haversine公式计算距离
        const a = Math.sin(Δφ/2) * Math.sin(Δφ/2) +
                  Math.cos(φ1) * Math.cos(φ2) *
                  Math.sin(Δλ/2) * Math.sin(Δλ/2);
        const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1-a));
        const distance = R * c;
        
        // 计算方位角 (从正北顺时针角度)
        const y = Math.sin(Δλ) * Math.cos(φ2);
        const x = Math.cos(φ1) * Math.sin(φ2) -
                  Math.sin(φ1) * Math.cos(φ2) * Math.cos(Δλ);
        let bearing = Math.atan2(y, x) * 180 / Math.PI;
        bearing = (bearing + 360) % 360;
        
        return { distance, bearing };
    }
    
    /**
     * 更新导航信息
     */
    updateNavigation() {
        if (!this.currentLocation || !this.targetLocation) return;
        
        const [lat1, lon1] = this.currentLocation;
        const [lat2, lon2] = this.targetLocation;
        const { distance, bearing } = this.calculateDistanceAndBearing(lat1, lon1, lat2, lon2);
        
        // 更新UI显示
        this.elements.distanceText.textContent = `${Math.round(distance)} 米`;
        this.elements.targetId.textContent = `#${this.targetId}`;
        this.elements.checkinRadiusText.textContent = `${this.currentCheckinRadius} 米`;
        this.elements.coordinatesText.textContent = 
            `${lat2.toFixed(5)}, ${lon2.toFixed(5)}`;
        
        // 更新罗盘箭头方向
        this.updateCompass(bearing, distance);
        
        // 检查是否到达目标
        if (distance < this.config.REACH_DISTANCE) {
            this.onTargetReached();
        }
        
        // 根据距离改变状态颜色
        if (distance < 20) {
            this.elements.distanceText.className = 'value status-arrived';
        } else if (distance < 100) {
            this.elements.distanceText.className = 'value status-near';
        } else {
            this.elements.distanceText.className = 'value';
        }
    }
    
    /**
     * 更新罗盘显示
     * @param {number} bearing - 目标相对于正北的方位角度数
     * @param {number} distance - 到目标的距离（米）
     */
    updateCompass(bearing = 0, distance = 0) {
        // 计算相对角度：如果设备朝向可用，调整指针角度使其始终指向目标
        let relativeBearing = bearing;
        if (this.isCompassAvailable) {
            // 相对角度 = 目标方位角 - 设备朝向角
            relativeBearing = bearing - this.deviceHeading;
            // 确保角度在0-360度范围内
            relativeBearing = (relativeBearing + 360) % 360;
        }
        
        // 绘制罗盘
        this.drawCompass(relativeBearing, bearing, distance);
    }
    
    /**
     * 处理设备朝向变化
     * @param {DeviceOrientationEvent} event - 设备朝向事件
     */
    handleOrientation(event) {
        // 结合设备朝向修正罗盘显示
        if (event.alpha !== null) {
            const deviceHeading = event.alpha; // 设备朝向 (0-360度)
            // 这里可以结合deviceHeading和bearing进行更精确的显示
        }
    }
    
    /**
     * 将角度转换为中文方位描述
     * @param {number} bearing - 方位角度数
     * @returns {string} 中文方位描述
     */
    getDirectionText(bearing) {
        const directions = [
            '北', '东北', '东', '东南', '南', '西南', '西', '西北'
        ];
        const index = Math.round(bearing / 45) % 8;
        return directions[index];
    }
    
    /**
     * 绘制罗盘
     * @param {number} relativeBearing - 相对方位角（指针在屏幕上的角度）
     * @param {number} trueBearing - 真实方位角（目标相对于正北的角度）
     * @param {number} distance - 到目标的距离
     */
    drawCompass(relativeBearing = 0, trueBearing = 0, distance = 0) {
        const canvas = this.elements.compassCanvas;
        const ctx = canvas.getContext('2d');
        const centerX = canvas.width / 2;
        const centerY = canvas.height / 2;
        const radius = Math.min(centerX, centerY) - 15;
        
        // 清空画布
        ctx.clearRect(0, 0, canvas.width, canvas.height);
        
        // 绘制外圈
        ctx.beginPath();
        ctx.arc(centerX, centerY, radius, 0, Math.PI * 2);
        ctx.strokeStyle = '#3498db';
        ctx.lineWidth = 3;
        ctx.stroke();
        
        // 绘制内圈
        ctx.beginPath();
        ctx.arc(centerX, centerY, radius - 8, 0, Math.PI * 2);
        ctx.strokeStyle = '#bdc3c7';
        ctx.lineWidth = 1;
        ctx.stroke();
        
        // 绘制方向刻度 (北、东、南、西) - 根据设备朝向旋转
        ['北', '东', '南', '西'].forEach((dir, i) => {
            const angle = i * Math.PI / 2 - (this.deviceHeading * Math.PI / 180);
            const x = centerX + (radius - 25) * Math.sin(angle);
            const y = centerY - (radius - 25) * Math.cos(angle);
            
            ctx.save();
            ctx.translate(x, y);
            ctx.rotate(angle + Math.PI / 2); // 保持文字正立
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.font = 'bold 14px "Microsoft YaHei"';
            ctx.fillStyle = dir === '北' ? '#e74c3c' : '#2c3e50';
            ctx.fillText(dir, 0, 0);
            ctx.restore();
        });
        
        // 绘制次要刻度 (每30度)
        for (let i = 0; i < 12; i++) {
            const angle = i * Math.PI / 6 - (this.deviceHeading * Math.PI / 180);
            const startX = centerX + (radius - 20) * Math.sin(angle);
            const startY = centerY - (radius - 20) * Math.cos(angle);
            const endX = centerX + (radius - 10) * Math.sin(angle);
            const endY = centerY - (radius - 10) * Math.cos(angle);
            
            ctx.beginPath();
            ctx.moveTo(startX, startY);
            ctx.lineTo(endX, endY);
            ctx.strokeStyle = '#7f8c8d';
            ctx.lineWidth = i % 3 === 0 ? 2 : 1; // 每90度加粗
            ctx.stroke();
        }
        
        // 绘制中心点
        ctx.beginPath();
        ctx.arc(centerX, centerY, 6, 0, Math.PI * 2);
        ctx.fillStyle = '#3498db';
        ctx.fill();
        
        // 绘制目标方向指针 (始终指向目标)
        ctx.save();
        ctx.translate(centerX, centerY);
        ctx.rotate(relativeBearing * Math.PI / 180);
        
        // 指针主体 (红色箭头)
        ctx.beginPath();
        ctx.moveTo(0, 0);
        ctx.lineTo(0, -radius + 15);
        ctx.strokeStyle = '#e74c3c';
        ctx.lineWidth = 5;
        ctx.lineCap = 'round';
        ctx.stroke();
        
        // 指针箭头
        ctx.beginPath();
        ctx.moveTo(0, -radius + 15);
        ctx.lineTo(-10, -radius + 35);
        ctx.lineTo(10, -radius + 35);
        ctx.closePath();
        ctx.fillStyle = '#e74c3c';
        ctx.fill();
        
        // 指针尾部装饰
        ctx.beginPath();
        ctx.arc(0, 12, 8, 0, Math.PI * 2);
        ctx.fillStyle = '#e74c3c';
        ctx.fill();
        
        ctx.restore();
        
        // 绘制方向指示文字
        ctx.save();
        ctx.translate(centerX, centerY + radius + 30);
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.font = 'bold 16px "Microsoft YaHei"';
        
        // 显示目标方向
        const directionText = this.getDirectionText(trueBearing);
        ctx.fillStyle = distance < this.currentCheckinRadius ? '#27ae60' : '#2c3e50';
        ctx.fillText(`目标方向: ${directionText}`, 0, 0);
        
        // 显示距离信息
        ctx.font = '14px "Microsoft YaHei"';
        if (distance < this.currentCheckinRadius) {
            ctx.fillStyle = '#27ae60';
            ctx.fillText('可签到!', 0, 25);
        } else {
            ctx.fillStyle = '#7f8c8d';
            ctx.fillText(`${Math.round(distance)} 米`, 0, 25);
        }
        
        ctx.restore();
    }
    
    /**
     * 生成新目标
     */
    generateNewTarget() {
        if (!this.currentLocation) {
            this.addLog('错误：无法生成目标，请先等待定位完成。', 'error');
            return;
        }
        
        const [baseLat, baseLon] = this.currentLocation;
        
        // 在指定半径内随机生成目标点
        const radiusKm = this.config.SEARCH_RADIUS / 1000;
        const radiusDeg = radiusKm / 111.32; // 粗略转换
        
        const angle = Math.random() * 2 * Math.PI;
        const dx = radiusDeg * Math.cos(angle);
        const dy = radiusDeg * Math.sin(angle) / Math.cos(baseLat * Math.PI / 180);
        
        const newLat = baseLat + dy;
        const newLon = baseLon + dx;
        
        this.targetLocation = [newLat, newLon];
        
        // 为当前目标生成随机签到半径 (50-500米)
        this.currentCheckinRadius = Math.floor(
            Math.random() * (this.config.MAX_CHECKIN_RADIUS - this.config.MIN_CHECKIN_RADIUS + 1)
        ) + this.config.MIN_CHECKIN_RADIUS;
        
        this.addLog(`新目标 #${this.targetId} 已生成 (签到半径: ${this.currentCheckinRadius}米)`);
        this.updateNavigation();
    }
    
    /**
     * 签到功能
     */
    checkIn() {
        if (!this.currentLocation || !this.targetLocation) {
            this.addLog('错误：无法签到，请先等待定位完成。', 'error');
            return;
        }
        
        const { distance } = this.calculateDistanceAndBearing(
            this.currentLocation[0], this.currentLocation[1],
            this.targetLocation[0], this.targetLocation[1]
        );
        
        // 检查是否在签到半径内
        if (distance <= this.currentCheckinRadius) {
            // 记录签到
            const record = {
                id: this.targetId,
                timestamp: new Date().toLocaleString('zh-CN'),
                targetLocation: this.targetLocation,
                playerLocation: this.currentLocation,
                distance: distance,
                checkinRadius: this.currentCheckinRadius
            };
            
            this.history.push(record);
            this.saveHistory();
            
            // 更新UI和日志
            this.addLog(`🎉 恭喜！目标 #${this.targetId} 签到成功 (距离: ${Math.round(distance)}米)`, 'success');
            this.targetId++;
            
            // 延迟生成下一个目标
            setTimeout(() => {
                this.generateNewTarget();
                this.addLog('已自动生成下一个目标，继续探索吧！');
            }, 2000);
        } else {
            // 不在签到范围内
            this.addLog(`❌ 签到失败！距离目标还有 ${Math.round(distance)}米，需要进入 ${this.currentCheckinRadius}米范围内才能签到。`, 'error');
        }
    }
    
    /**
     * 到达目标处理 (已弃用，改为手动签到)
     */
    onTargetReached() {
        // 此方法已弃用，改为手动签到
        this.addLog('提示：请使用签到按钮进行手动签到', 'info');
    }
    
    /**
     * 保存历史记录到本地存储
     */
    saveHistory() {
        localStorage.setItem(this.config.HISTORY_KEY, JSON.stringify(this.history));
    }
    
    /**
     * 从本地存储加载历史记录
     */
    loadHistory() {
        const saved = localStorage.getItem(this.config.HISTORY_KEY);
        if (saved) {
            try {
                this.history = JSON.parse(saved);
                this.addLog(`已加载 ${this.history.length} 条历史记录`);
            } catch (e) {
                this.history = [];
                console.error('加载历史记录失败:', e);
            }
        }
    }
    
    /**
     * 清空历史记录
     */
    clearHistory() {
        if (confirm('确定要清空所有签到历史吗？此操作不可撤销。')) {
            this.history = [];
            localStorage.removeItem(this.config.HISTORY_KEY);
            this.renderHistory();
            this.addLog('历史记录已清空', 'warning');
        }
    }
    
    /**
     * 显示历史记录模态框
     */
    showHistory() {
        this.renderHistory();
        this.elements.historyModal.style.display = 'block';
    }
    
    /**
     * 隐藏历史记录模态框
     */
    hideHistory() {
        this.elements.historyModal.style.display = 'none';
    }
    
    /**
     * 渲染历史记录列表
     */
    renderHistory() {
        const container = this.elements.historyList;
        
        if (this.history.length === 0) {
            container.innerHTML = '<div class="empty-history">暂无签到历史</div>';
            return;
        }
        
        // 显示最近10条记录，按时间倒序
        const recentHistory = [...this.history].reverse().slice(0, 10);
        
        container.innerHTML = recentHistory.map(record => `
            <div class="history-item">
                <div class="history-header">
                    <span class="history-target">目标 #${record.id}</span>
                    <span class="history-time">${record.timestamp}</span>
                </div>
                <div class="history-details">
                    距离: ${Math.round(record.distance)} 米 | 
                    签到半径: ${record.checkinRadius || 10} 米 | 
                    坐标: ${record.targetLocation[0].toFixed(5)}, ${record.targetLocation[1].toFixed(5)}
                </div>
            </div>
        `).join('');
    }
    
    /**
     * 添加日志条目
     * @param {string} message - 日志消息
     * @param {string} type - 日志类型 (info, error, success, warning, simulate)
     */
    addLog(message, type = 'info') {
        const logEntry = document.createElement('div');
        logEntry.className = `log-entry log-${type}`;
        logEntry.innerHTML = `
            <span class="log-time">${new Date().toLocaleTimeString('zh-CN', {hour12: false})}</span>
            <span class="log-message">${message}</span>
        `;
        
        this.elements.logContainer.prepend(logEntry);
        
        // 保持日志数量
        const logs = this.elements.logContainer.querySelectorAll('.log-entry');
        if (logs.length > 20) {
            logs[logs.length - 1].remove();
        }
    }
    
    /**
     * 更新状态显示
     * @param {string} message - 状态消息
     * @param {string} type - 状态类型 (info, error, success, warning)
     */
    updateStatus(message, type = 'info') {
        this.elements.statusText.textContent = message;
        this.elements.statusText.className = `value status-${type}`;
    }
    
    /**
     * 模拟移动功能 (已移除，改为手动签到系统)
     */
    // 此功能已被移除，改为手动签到系统
}

// 页面加载完成后初始化游戏
document.addEventListener('DOMContentLoaded', () => {
    // 请求位置权限的友好提示
    if ('geolocation' in navigator) {
        const game = new TreasureHuntGame();
        window.treasureGame = game; // 便于调试
        
        // 添加到全局，方便在浏览器控制台调试
        console.log('地理探索游戏已启动。使用 window.treasureGame 访问游戏实例。');
    } else {
        alert('您的浏览器不支持地理定位功能，无法运行此游戏。请使用Chrome、Firefox或Edge等现代浏览器。');
    }
});