/* eslint-env browser */

;(function bootstrapWebApp() {
	const WORKER_BASE = 'https://download.vues.cn'
	const RECORDS_PAGE_SIZE = 20
	const SVG_NS = 'http://www.w3.org/2000/svg'

	const $ = (id) => document.getElementById(id)

	function readInitialState() {
		const el = $('initial-state')
		if (!el) return {}
		try {
			return JSON.parse(el.textContent || '{}')
		} catch {
			return {}
		}
	}

	function createSvgUse(iconId, extraClass = 'lucide-sm') {
		const svg = document.createElementNS(SVG_NS, 'svg')
		svg.setAttribute('class', `lucide ${extraClass}`)
		svg.setAttribute('aria-hidden', 'true')
		const use = document.createElementNS(SVG_NS, 'use')
		use.setAttribute('href', `#${iconId}`)
		svg.appendChild(use)
		return svg
	}

	function setupDialogLightDismissFallback() {
		if (typeof HTMLDialogElement === 'undefined' || 'closedBy' in HTMLDialogElement.prototype) {
			return
		}
		const isOutside = (e, dialog) => {
			const r = dialog.getBoundingClientRect()
			return (
				e.clientX < r.left ||
				e.clientX > r.right ||
				e.clientY < r.top ||
				e.clientY > r.bottom
			)
		}
		document.querySelectorAll('dialog[closedby="any"]').forEach((dialog) => {
			let pressedOutside = false
			dialog.addEventListener('pointerdown', (e) => {
				pressedOutside = isOutside(e, dialog)
			})
			dialog.addEventListener('pointerup', (e) => {
				if (pressedOutside && isOutside(e, dialog)) dialog.close()
			})
		})
	}

	function initApp() {
		const initialState = readInitialState()
		const mpConfig = initialState.mpConfig || {}

		// ── 运行时状态 ──
		const state = {
			page: 'index',
			isParsing: false,
			parseResult: null,
			currentRecordId: null,
			currentShareText: '',
			hasReportedDownload: false,
			imageList: [],
			activeTab: 'video',
			projectTitle: '',
			projectDesc: '',
			coverDownloading: false,
			downloading: false,
			records: [],
			recordsPage: 1,
			recordsHasMore: true,
			recordsLoading: false,
			recordsRefreshing: false,
			recordsLoadingMore: false,
			recordsLoadError: false,
			recordsReqSeq: 0,
			recordsObserver: null,
			ptrDoneTimer: null,
			toastTimer: null
		}

		// ── DOM 引用 ──
		const el = {
			btnBack: $('btn-back'),
			viewIndex: $('view-index'),
			viewDetail: $('view-detail'),
			viewRecords: $('view-records'),
			siteFooter: $('site-footer'),
			detailBottomAction: $('detail-bottom-action'),
			shareInput: $('share-input'),
			btnHistory: $('btn-history'),
			btnAbout: $('btn-about'),
			btnPaste: $('btn-paste'),
			btnClear: $('btn-clear'),
			btnParse: $('btn-parse'),
			btnParseText: $('btn-parse-text'),
			exampleList: $('example-list'),
			btnMpQrcode: $('btn-mp-qrcode'),
			btnMpQrcodeDownload: $('btn-mp-qrcode-download'),
			btnMpCopyName: $('btn-mp-copy-name'),
			mpQrcodeImg: $('mp-qrcode-img'),
			// 详情页
			detailAvatarBtn: $('detail-avatar-btn'),
			detailAvatar: $('detail-avatar'),
			detailAuthorName: $('detail-author-name'),
			detailAuthorNameText: $('detail-author-name-text'),
			detailAuthorId: $('detail-author-id'),
			detailAuthorIdText: $('detail-author-id-text'),
			detailTitleBtn: $('detail-title-btn'),
			detailTitle: $('detail-title'),
			detailDescBtn: $('detail-desc-btn'),
			detailDesc: $('detail-desc'),
			detailCopyPanel: $('detail-copy-panel'),
			detailCopyTitleSection: $('detail-copy-title-section'),
			detailCopyDescSection: $('detail-copy-desc-section'),
			detailCopyEmpty: $('detail-copy-empty'),
			detailPlatformSource: $('detail-platform-source'),
			detailPlatformIcon: $('detail-platform-icon'),
			statDigg: $('stat-digg'),
			statComment: $('stat-comment'),
			statShare: $('stat-share'),
			statCollect: $('stat-collect'),
			tabVideo: $('tab-video'),
			tabCover: $('tab-cover'),
			tabImages: $('tab-images'),
			tabImagesLabel: $('tab-images-label'),
			tabCopy: $('tab-copy'),
			videoPlayerCard: $('video-player-card'),
			videoCoverPanel: $('video-cover-panel'),
			detailCoverBtn: $('detail-cover-btn'),
			detailCoverImg: $('detail-cover-img'),
			btnSaveCover: $('btn-save-cover'),
			btnSaveCoverText: $('btn-save-cover-text'),
			videoPlayer: $('detail-video-player'),
			imageSection: $('detail-image-section'),
			imageSelectedCount: $('detail-image-selected-count'),
			imageTotalLabel: $('detail-image-total-label'),
			btnSelectAll: $('btn-select-all'),
			btnSelectAllIcon: $('btn-select-all-icon'),
			btnSelectAllText: $('btn-select-all-text'),
			imageGrid: $('detail-image-grid'),
			btnDownload: $('btn-download-primary'),
			btnDownloadIcon: $('btn-download-icon'),
			downloadProgressBar: $('download-progress-bar'),
			btnDownloadText: $('btn-download-text'),
			// 历史记录页
			recordsPtr: $('records-ptr'),
			ptrArrowIcon: $('ptr-arrow-icon'),
			ptrSpinIcon: $('ptr-spin-icon'),
			ptrDoneIcon: $('ptr-done-icon'),
			ptrText: $('ptr-text'),
			recordsSkeleton: $('records-skeleton'),
			recordsEmpty: $('records-empty'),
			recordsEmptyDesc: $('records-empty-desc'),
			btnRecordsRetry: $('btn-records-retry'),
			recordsList: $('records-list'),
			recordsSentinel: $('records-sentinel'),
			recordsMoreLoading: $('records-more-loading'),
			btnRecordsMoreRetry: $('btn-records-more-retry'),
			btnRecordsMore: $('btn-records-more'),
			recordsNoMore: $('records-no-more'),
			// 弹窗与提示
			infoDialog: $('info-dialog'),
			infoDialogTitle: $('info-dialog-title'),
			infoDialogContent: $('info-dialog-content'),
			infoDialogConfirm: $('info-dialog-confirm'),
			lightboxDialog: $('lightbox-dialog'),
			lightboxImg: $('lightbox-img'),
			toastBox: $('toast-box')
		}

		// ── 基础工具 ──
		const showToast = (msg, duration = 2000) => {
			el.toastBox.textContent = msg
			el.toastBox.hidden = false
			if (state.toastTimer) clearTimeout(state.toastTimer)
			state.toastTimer = setTimeout(() => {
				el.toastBox.hidden = true
			}, duration)
		}

		const openModal = ({ title, paragraphs, centered = true, confirmText = '确定' }) => {
			el.infoDialogTitle.textContent = title || '提示'
			el.infoDialogContent.className = centered
				? 'modal-content modal-content-center'
				: 'modal-content'
			el.infoDialogContent.replaceChildren()
			const lines = Array.isArray(paragraphs) ? paragraphs : [String(paragraphs || '')]
			lines.forEach((line) => {
				const p = document.createElement('p')
				p.textContent = line
				el.infoDialogContent.appendChild(p)
			})
			el.infoDialogConfirm.textContent = confirmText
			if (!el.infoDialog.open) el.infoDialog.showModal()
		}

		const openAboutDialog = () => {
			const sections =
				Array.isArray(mpConfig.dialogSections) && mpConfig.dialogSections.length > 0
					? mpConfig.dialogSections
					: [
							'支持解析抖音、快手、小红书、哔哩哔哩、今日头条等平台的视频/图文链接，无水印下载。',
							'本工具永久免费使用，无任何隐藏收费，也不提供付费解锁功能。如遇索要费用的行为，请勿相信。',
							'我们仅将您粘贴的链接发送至解析服务器获取下载地址，不会收集、存储您的任何个人信息。解析服务器不保留任何请求日志。',
							'如有问题或建议，请联系 youhuabujianye@gmail.com'
						]
			openModal({
				title: mpConfig.dialogTitle || '工具说明',
				paragraphs: sections,
				centered: false,
				confirmText: '关闭'
			})
		}

		const previewImage = (url) => {
			if (!url) return
			el.lightboxImg.src = url
			if (!el.lightboxDialog.open) el.lightboxDialog.showModal()
		}

		const getOpenId = () => {
			let id = localStorage.getItem('dou_openid')
			if (!id) {
				id = `web_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`
				localStorage.setItem('dou_openid', id)
			}
			return id
		}

		const getPlatformIcon = (platform, explicitIcon) =>
			explicitIcon || (platform ? `/images/app/${platform}.svg` : '')

		const PLATFORM_ID_LABELS = {
			douyin: '抖音号',
			xiaohongshu: '小红书号',
			kuaishou: '快手号',
			bilibili: 'B站UID',
			toutiao: '头条号'
		}

		const getPlatformIdLabel = (platform, platformName) => {
			const key = String(platform || '')
				.trim()
				.toLowerCase()
			if (PLATFORM_ID_LABELS[key]) return PLATFORM_ID_LABELS[key]
			const name = String(platformName || '').trim()
			if (name && name !== '其他') return `${name}号`
			return '作者ID'
		}

		const formatPlatformName = (p) => {
			const found = (mpConfig.platforms || []).find((item) => item.key === p)
			return found ? found.name : '其他'
		}

		const formatCount = (count) => {
			if (!count && count !== 0) return '0'
			const num = Number(count)
			if (Number.isNaN(num)) return String(count)
			return num >= 10000 ? `${(num / 10000).toFixed(1)}w` : String(num)
		}

		const formatTime = (dateStr) => {
			if (!dateStr) return ''
			const d = new Date(dateStr)
			if (Number.isNaN(d.getTime())) return String(dateStr)
			const pad = (n) => (n < 10 ? `0${n}` : String(n))
			return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`
		}

		const formatBytes = (bytes) => {
			if (!bytes || bytes <= 0) return '0 KB'
			if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)}MB`
			return `${Math.max(1, Math.round(bytes / 1024))}KB`
		}

		const sanitizeFileName = (name, fallback = 'video', maxLen = 80) => {
			const cleaned = String(name || '')
				.replace(/[\\/:*?"<>|\r\n]+/g, ' ')
				.replace(/\s+/g, ' ')
				.trim()
				.slice(0, maxLen)
			return cleaned || fallback
		}

		// 规范化 Web 端下载文件名：[平台] 作者(@作者号) - 标题
		const buildDownloadFileName = (result, fallback = 'video') => {
			const platformName = sanitizeFileName(
				result?.platform_name || formatPlatformName(result?.platform),
				'',
				16
			)
			const authorName = sanitizeFileName(result?.author?.nickname, '', 24)
			const authorId = sanitizeFileName(result?.author?.author_id, '', 32)
			const title = sanitizeFileName(result?.project?.title || result?.project?.desc, '', 48)

			const prefixParts = []
			if (platformName && platformName !== '其他') {
				prefixParts.push(`[${platformName}]`)
			}
			if (authorName && authorId) {
				prefixParts.push(`${authorName}(@${authorId})`)
			} else if (authorName) {
				prefixParts.push(authorName)
			} else if (authorId) {
				prefixParts.push(`@${authorId}`)
			}

			const metaPrefix = prefixParts.join(' ')
			if (metaPrefix && title) {
				return sanitizeFileName(`${metaPrefix} - ${title}`, fallback, 110)
			}
			return sanitizeFileName(metaPrefix || title, fallback, 110)
		}

		const markRecordDownloaded = () => {
			if (state.hasReportedDownload) return
			const recordId = state.currentRecordId
			const openid = getOpenId()
			const url = state.currentShareText
			if (!recordId && (!openid || !url)) return
			state.hasReportedDownload = true
			fetch('/api/records/downloaded', {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({
					record_id: recordId || undefined,
					openid,
					url
				})
			}).catch(() => {
				state.hasReportedDownload = false
			})
		}

		const normalizeHttpsUrl = (url) => {
			if (!url) return ''
			const trimmed = String(url).trim()
			return window.location.protocol === 'https:'
				? trimmed.replace(/^http:\/\//i, 'https://')
				: trimmed
		}

		const isInvalidMediaContentType = (ct = '') => {
			const lower = String(ct).toLowerCase()
			return lower.includes('text/html') || lower.includes('application/json')
		}

		const copyToClipboard = async (text) => {
			if (!text) return false
			if (navigator.clipboard && window.isSecureContext) {
				try {
					await navigator.clipboard.writeText(String(text))
					return true
				} catch {
					// fallback
				}
			}
			try {
				const ta = document.createElement('textarea')
				ta.value = String(text)
				ta.style.cssText = 'position:fixed;left:-9999px;top:-9999px'
				document.body.appendChild(ta)
				ta.focus()
				ta.select()
				const ok = document.execCommand('copy')
				document.body.removeChild(ta)
				return ok
			} catch {
				return false
			}
		}

		const copyWithToast = async (text, successMsg) => {
			const val = String(text || '').trim()
			if (!val) return
			showToast((await copyToClipboard(val)) ? successMsg : '复制失败')
		}

		// ── 页面视图切换 ──
		const goToPage = (page, { updateHash = true } = {}) => {
			const target = page === 'detail' && !state.parseResult ? 'index' : page
			state.page = target
			if (updateHash && window.location.hash !== `#${target}`) {
				window.location.hash = target
			}
			el.btnBack.hidden = target === 'index'
			el.viewIndex.hidden = target !== 'index'
			el.viewDetail.hidden = target !== 'detail'
			el.viewRecords.hidden = target !== 'records'
			el.siteFooter.hidden = target !== 'index'
			el.detailBottomAction.hidden = target !== 'detail'
			document.body.classList.toggle('page-records', target === 'records')

			if (target !== 'detail') {
				el.videoPlayer.pause()
			}
			window.scrollTo({ top: 0, behavior: 'instant' })
			if (target === 'records') {
				resetPtrUI()
				fetchRecords({ reset: true })
			} else {
				resetPtrUI()
				disconnectRecordsObserver()
			}
		}

		// ── 详情页渲染 ──
		const getSelectedCount = () => state.imageList.filter((item) => item.selected).length

		const getPrimaryButtonLabel = () => {
			if (state.parseResult?.project?.type === 'video') {
				return '下载视频'
			}
			return `下载图片 (${getSelectedCount()})`
		}

		const setDownloadButtonUI = ({ downloading = false, progress = 0, text = '' }) => {
			state.downloading = downloading
			el.btnDownload.disabled = downloading
			el.btnDownload.classList.toggle('downloading', downloading)
			if (downloading && progress > 0) {
				el.downloadProgressBar.hidden = false
				el.downloadProgressBar.style.width = `${progress}%`
			} else {
				el.downloadProgressBar.hidden = true
				el.downloadProgressBar.style.width = '0%'
			}
			if (el.btnDownloadIcon) {
				el.btnDownloadIcon.setAttribute('href', '#i-download')
			}
			el.btnDownloadText.textContent = text || getPrimaryButtonLabel()
		}

		const syncImageSelectionUI = () => {
			const selectedCount = getSelectedCount()
			const totalCount = state.imageList.length
			const allSelected = totalCount > 0 && selectedCount === totalCount
			if (el.imageSelectedCount) {
				el.imageSelectedCount.textContent = String(selectedCount)
				el.imageSelectedCount.classList.toggle('is-active', selectedCount > 0)
			}
			if (el.imageTotalLabel) {
				el.imageTotalLabel.textContent = `/ ${totalCount} 张`
			}
			el.btnSelectAll.classList.toggle('is-selected', allSelected)
			el.btnSelectAllText.textContent = allSelected ? '取消全选' : '全选'
			if (el.btnSelectAllIcon) {
				el.btnSelectAllIcon.setAttribute(
					'href',
					allSelected ? '#i-circle-check' : '#i-circle'
				)
			}
			if (!state.downloading && state.parseResult?.project?.type !== 'video') {
				el.btnDownloadText.textContent = `下载图片 (${selectedCount})`
			}
			el.imageGrid.querySelectorAll('.select-badge').forEach((badge) => {
				const id = Number(badge.dataset.imageId)
				const found = state.imageList.find((item) => item.id === id)
				const selected = Boolean(found && found.selected)
				badge.classList.toggle('selected', selected)
				badge.setAttribute('aria-pressed', String(selected))
				badge.setAttribute('aria-label', selected ? '取消选择该图片' : '选择该图片')
			})
		}

		const switchDetailTab = (tab) => {
			const isVideo = state.parseResult?.project?.type === 'video'
			const hasCover = Boolean(state.parseResult?.project?.cover)
			let target = tab
			if (isVideo) {
				if (target !== 'video' && target !== 'cover' && target !== 'copy') target = 'video'
				if (target === 'cover' && !hasCover) target = 'video'
			} else if (target !== 'images' && target !== 'copy') {
				target = 'images'
			}

			if (state.activeTab === 'video' && target !== 'video') {
				el.videoPlayer.pause()
			}
			state.activeTab = target

			const tabs = [
				[el.tabVideo, 'video'],
				[el.tabCover, 'cover'],
				[el.tabImages, 'images'],
				[el.tabCopy, 'copy']
			]
			tabs.forEach(([btn, key]) => {
				if (!btn) return
				const active = target === key
				btn.classList.toggle('is-active', active)
				btn.setAttribute('aria-selected', String(active))
			})

			el.videoPlayerCard.hidden = target !== 'video'
			el.videoCoverPanel.hidden = target !== 'cover'
			el.imageSection.hidden = target !== 'images'
			el.detailCopyPanel.hidden = target !== 'copy'
		}

		const renderDetailView = (data, { recordId = null, shareText = '' } = {}) => {
			state.parseResult = data
			state.currentRecordId = recordId || null
			state.currentShareText = shareText || ''
			state.hasReportedDownload = false
			const project = data.project || {}
			const author = data.author || {}
			const stats = data.statistics || {}

			const platformIcon = getPlatformIcon(data.platform, data.platform_icon)
			const platformName = data.platform_name || formatPlatformName(data.platform)
			const idLabel = getPlatformIdLabel(data.platform, platformName)

			const nickname = String(author.nickname || '').trim()
			const authorId = String(author.author_id || '').trim()
			const titleText = String(project.title || '').trim()
			const rawDesc = String(project.desc || '').trim()
			const descText = rawDesc && rawDesc !== titleText ? rawDesc : ''
			state.projectTitle = titleText
			state.projectDesc = descText

			el.detailAvatar.src = author.avatar || ''
			el.detailAuthorName.hidden = !nickname
			el.detailAuthorNameText.textContent = nickname
			el.detailAuthorId.hidden = !authorId
			el.detailAuthorIdText.textContent = authorId ? `@${authorId}` : ''
			el.detailAuthorId.title = `点击复制${idLabel}`

			el.detailCopyTitleSection.hidden = !titleText
			el.detailTitle.textContent = titleText
			el.detailCopyDescSection.hidden = !descText
			el.detailDesc.textContent = descText
			el.detailCopyEmpty.hidden = Boolean(titleText || descText)

			el.statDigg.textContent = formatCount(stats.digg_count)
			el.statComment.textContent = formatCount(stats.comment_count)
			el.statShare.textContent = formatCount(stats.share_count)
			el.statCollect.textContent = formatCount(stats.collect_count)

			if (data.platform) {
				el.detailPlatformSource.hidden = false
				el.detailPlatformIcon.src = platformIcon
				el.detailPlatformIcon.alt = platformName
			} else {
				el.detailPlatformSource.hidden = true
			}

			if (project.type === 'video') {
				state.imageList = []
				const hasCover = Boolean(project.cover)
				el.tabVideo.hidden = false
				el.tabCover.hidden = !hasCover
				el.tabImages.hidden = true
				el.detailCoverImg.src = hasCover ? project.cover : ''

				const rawUrl = project.url_list?.[0] || ''
				const useProxy =
					project.preview_use_proxy !== undefined
						? Boolean(project.preview_use_proxy)
						: data.platform === 'bilibili'
				el.videoPlayer.poster = project.cover || ''
				el.videoPlayer.src = rawUrl
					? useProxy
						? `${WORKER_BASE}/api/proxyFile?url=${encodeURIComponent(rawUrl)}&mediaType=video`
						: rawUrl
					: ''
				el.btnSaveCover.disabled = false
				el.btnSaveCoverText.textContent = '点此保存封面'
				switchDetailTab('video')
				setDownloadButtonUI({ downloading: false, text: '下载视频' })
			} else {
				el.tabVideo.hidden = true
				el.tabCover.hidden = true
				el.tabImages.hidden = false
				el.videoPlayer.removeAttribute('src')
				el.videoPlayer.load()

				const urls = Array.isArray(project.url_list) ? project.url_list : []
				state.imageList = urls.map((url, idx) => ({ id: idx + 1, url, selected: true }))
				el.tabImagesLabel.textContent = `图片 (${state.imageList.length})`

				const frag = document.createDocumentFragment()
				state.imageList.forEach((item) => {
					const card = document.createElement('div')
					card.className = 'image-card'

					const img = document.createElement('img')
					img.className = 'image-content'
					img.src = item.url
					img.alt = `解析图片 ${item.id}`
					img.loading = 'lazy'
					img.addEventListener('click', () => previewImage(item.url))

					const badge = document.createElement('button')
					badge.type = 'button'
					badge.className = 'select-badge selected'
					badge.dataset.imageId = String(item.id)
					badge.setAttribute('aria-pressed', 'true')
					badge.setAttribute('aria-label', '取消选择该图片')
					badge.appendChild(createSvgUse('i-check', 'lucide-sm'))
					badge.addEventListener('click', (e) => {
						e.stopPropagation()
						item.selected = !item.selected
						syncImageSelectionUI()
					})

					card.append(img, badge)
					frag.appendChild(card)
				})
				el.imageGrid.replaceChildren(frag)
				switchDetailTab('images')
				setDownloadButtonUI({
					downloading: false,
					text: `下载图片 (${state.imageList.length})`
				})
				syncImageSelectionUI()
			}
		}

		// ── 解析提交 ──
		const parseVideo = async () => {
			if (state.isParsing) return
			const text = el.shareInput.value.trim()
			if (!text) {
				showToast('请输入链接信息')
				return
			}
			state.isParsing = true
			el.btnParse.disabled = true
			el.btnParse.classList.add('loading')
			el.btnParseText.textContent = '解析中...'
			try {
				const res = await fetch('/api/parse', {
					method: 'POST',
					headers: { 'Content-Type': 'application/json' },
					body: JSON.stringify({
						shareText: text,
						openid: getOpenId(),
						direct: 1,
						source: 'web'
					})
				})
				const data = await res.json()
				if (res.ok && data.success) {
					renderDetailView(data.data, {
						recordId: data.record_id || null,
						shareText: text
					})
					goToPage('detail')
				} else {
					openModal({
						title: '解析失败',
						paragraphs: [data?.error || `服务器异常 (${res.status})，请稍后重试`]
					})
				}
			} catch {
				openModal({
					title: '网络错误',
					paragraphs: ['网络请求失败，请检查网络后重试']
				})
			} finally {
				state.isParsing = false
				el.btnParse.disabled = false
				el.btnParse.classList.remove('loading')
				el.btnParseText.textContent = '立即解析'
			}
		}

		// ── 下载能力（直连优先 + 自动降级代理） ──
		const triggerBlobDownload = (blob, fileName) => {
			const blobUrl = URL.createObjectURL(blob)
			const a = document.createElement('a')
			a.href = blobUrl
			a.download = fileName
			document.body.appendChild(a)
			a.click()
			document.body.removeChild(a)
			setTimeout(() => URL.revokeObjectURL(blobUrl), 1000)
		}

		const fetchImageBlobWithFallback = async (rawUrl, platform) => {
			const proxyUrl = `${WORKER_BASE}/api/proxyFile?url=${encodeURIComponent(rawUrl)}`
			let res
			try {
				res = await fetch(normalizeHttpsUrl(rawUrl), { referrerPolicy: 'no-referrer' })
				const ct = res.headers.get('content-type') || ''
				if (!res.ok) throw new Error(`HTTP ${res.status}`)
				if (isInvalidMediaContentType(ct)) {
					throw new Error(`返回非图片类型(${ct.split(';')[0]})`)
				}
			} catch (corsErr) {
				const reason = `Web端图片直连失败(${corsErr?.message || 'CORS或网络受限'})`
				res = await fetch(
					`${proxyUrl}&fallback=1&source=web&platform=${encodeURIComponent(platform)}&mediaType=image&reason=${encodeURIComponent(reason)}`
				)
			}
			const finalCt = res.headers.get('content-type') || ''
			if (!res.ok || isInvalidMediaContentType(finalCt)) {
				throw new Error(`代理下载失败 HTTP ${res.status}`)
			}
			return res.blob()
		}

		const downloadCover = async () => {
			if (state.coverDownloading) return
			const coverUrl = state.parseResult?.project?.cover
			if (!coverUrl) {
				showToast('暂无封面图')
				return
			}
			const platform = state.parseResult?.platform || ''
			const fileBase = buildDownloadFileName(state.parseResult, 'cover')
			state.coverDownloading = true
			el.btnSaveCover.disabled = true
			el.btnSaveCoverText.textContent = '保存中...'
			try {
				const blob = await fetchImageBlobWithFallback(coverUrl, platform)
				triggerBlobDownload(blob, `${fileBase}_cover.jpg`)
				showToast('封面已开始保存')
			} catch {
				showToast('封面下载失败，请重试')
			} finally {
				state.coverDownloading = false
				el.btnSaveCover.disabled = false
				el.btnSaveCoverText.textContent = '点此保存封面'
			}
		}

		const triggerProxyVideoDownload = (rawUrl, title, fallbackMeta = null) => {
			let downloadUrl = `${WORKER_BASE}/api/download-stream?url=${encodeURIComponent(rawUrl)}&title=${encodeURIComponent(title || 'video')}`
			if (fallbackMeta && fallbackMeta.fallback) {
				downloadUrl += `&fallback=1&source=web&platform=${encodeURIComponent(fallbackMeta.platform || '')}&reason=${encodeURIComponent(fallbackMeta.reason || '')}`
			}
			const a = document.createElement('a')
			a.href = downloadUrl
			a.target = '_blank'
			a.rel = 'noopener noreferrer'
			document.body.appendChild(a)
			a.click()
			document.body.removeChild(a)
		}

		const downloadVideo = async () => {
			if (state.downloading) {
				showToast('视频正在下载中，请稍候')
				return
			}
			const rawUrl = state.parseResult?.project?.url_list?.[0] || ''
			if (!rawUrl) {
				showToast('视频地址无效')
				return
			}
			const limitMsg = state.parseResult?.project?.download_limit_msg
			if (limitMsg) {
				openModal({ title: '温馨提示', paragraphs: [limitMsg], confirmText: '我知道了' })
				return
			}

			const sizeList = state.parseResult?.project?.size_list || []
			const knownSize = sizeList.length > 0 && sizeList[0] > 0 ? sizeList[0] : 0
			const platform = state.parseResult?.platform || ''
			const fileBase = buildDownloadFileName(state.parseResult, 'video')

			setDownloadButtonUI({ downloading: true, progress: 0, text: '直连下载中...' })
			try {
				const res = await fetch(normalizeHttpsUrl(rawUrl), {
					referrerPolicy: 'no-referrer'
				})
				if (!res.ok) throw new Error(`HTTP ${res.status}`)
				const contentType = res.headers.get('content-type') || ''
				if (isInvalidMediaContentType(contentType)) {
					throw new Error(`返回非媒体类型(${contentType.split(';')[0]})`)
				}

				const headerLen = parseInt(res.headers.get('content-length') || '0', 10)
				const totalBytes = headerLen > 0 ? headerLen : knownSize

				let blob
				if (res.body && typeof res.body.getReader === 'function') {
					const reader = res.body.getReader()
					const chunks = []
					let receivedBytes = 0
					for (;;) {
						const { done, value } = await reader.read()
						if (done) break
						if (value) {
							chunks.push(value)
							receivedBytes += value.byteLength
							if (totalBytes > 0) {
								const pct = Math.min(
									99,
									Math.round((receivedBytes / totalBytes) * 100)
								)
								setDownloadButtonUI({
									downloading: true,
									progress: pct,
									text: `直连下载 ${pct}%`
								})
							} else {
								setDownloadButtonUI({
									downloading: true,
									progress: 0,
									text: `直连下载 ${formatBytes(receivedBytes)}`
								})
							}
						}
					}
					setDownloadButtonUI({ downloading: true, progress: 100, text: '正在保存...' })
					blob = new Blob(chunks, { type: contentType.split(';')[0] || 'video/mp4' })
				} else {
					blob = await res.blob()
				}

				triggerBlobDownload(blob, `${fileBase}.mp4`)
				markRecordDownloaded()
				showToast('视频已开始保存（高速直连）')
			} catch (err) {
				console.warn('[Web 视频直连下载失败，自动降级代理]', err?.message || err)
				showToast('直连受限，已自动切换代理下载')
				triggerProxyVideoDownload(rawUrl, fileBase, {
					fallback: true,
					platform,
					reason: `Web端视频直连失败(${err?.message || 'CORS或网络受限'})`
				})
				markRecordDownloaded()
			} finally {
				setDownloadButtonUI({ downloading: false })
			}
		}

		const downloadImages = async () => {
			if (state.downloading) {
				showToast('图片正在下载中，请稍候')
				return
			}
			const selected = state.imageList.filter((i) => i.selected)
			if (selected.length === 0) {
				showToast('请先选择图片')
				return
			}

			const platform = state.parseResult?.platform || ''
			const fileBase = buildDownloadFileName(state.parseResult, 'image')
			const total = selected.length
			let successCount = 0
			let failCount = 0
			setDownloadButtonUI({ downloading: true, progress: 0, text: `下载中 0/${total}` })

			try {
				for (let i = 0; i < total; i++) {
					const img = selected[i]
					try {
						const blob = await fetchImageBlobWithFallback(img.url, platform)
						triggerBlobDownload(blob, `${fileBase}_${img.id}.jpg`)
						successCount++
					} catch (e) {
						failCount++
						console.error('图片下载失败', e)
					}
					const completed = successCount + failCount
					setDownloadButtonUI({
						downloading: true,
						progress: Math.round((completed / total) * 100),
						text: `下载中 ${completed}/${total}`
					})
					if (i < total - 1) await new Promise((r) => setTimeout(r, 300))
				}
			} finally {
				setDownloadButtonUI({ downloading: false })
			}

			if (successCount > 0) markRecordDownloaded()

			if (failCount === 0) showToast(`已保存 ${successCount} 张图片`)
			else if (successCount === 0) showToast('图片下载失败，请稍后重试')
			else showToast(`成功 ${successCount} 张，失败 ${failCount} 张`)
		}

		// ── 历史记录（下拉刷新 + 分页 + 上拉触底自动加载） ──
		const PTR_THRESHOLD = 52
		const PTR_MAX_PULL = 84

		const setPtrUI = ({
			height = 0,
			ready = false,
			refreshing = false,
			done = false,
			settling = false
		}) => {
			if (!el.recordsPtr) return
			el.recordsPtr.classList.toggle('is-settling', settling)
			el.recordsPtr.classList.toggle('is-ready', ready && !refreshing && !done)
			el.recordsPtr.classList.toggle('is-refreshing', refreshing)
			el.recordsPtr.classList.toggle('is-done', done)
			el.recordsPtr.style.height = `${height}px`
			el.recordsPtr.style.opacity = height > 0 ? String(Math.min(1, height / 36)) : '0'
			el.ptrArrowIcon.toggleAttribute('hidden', refreshing || done)
			el.ptrSpinIcon.toggleAttribute('hidden', !refreshing)
			if (el.ptrDoneIcon) el.ptrDoneIcon.toggleAttribute('hidden', !done)
			if (done) {
				el.ptrText.textContent = '刷新成功'
			} else if (refreshing) {
				el.ptrText.textContent = '正在刷新...'
			} else if (ready) {
				el.ptrText.textContent = '释放立即刷新'
			} else {
				el.ptrText.textContent = '下拉刷新'
			}
		}

		const resetPtrUI = ({ showDone = false } = {}) => {
			if (state.ptrDoneTimer) {
				clearTimeout(state.ptrDoneTimer)
				state.ptrDoneTimer = null
			}
			state.recordsRefreshing = false
			if (showDone) {
				setPtrUI({ height: 38, done: true, settling: true })
				state.ptrDoneTimer = setTimeout(() => {
					state.ptrDoneTimer = null
					setPtrUI({ height: 0, settling: true })
				}, 800)
			} else {
				setPtrUI({ height: 0, settling: true })
			}
		}

		const initRecordsPullToRefresh = () => {
			let tracking = false
			let startX = 0
			let startY = 0
			let currentPull = 0

			el.viewRecords.addEventListener(
				'touchstart',
				(e) => {
					if (
						state.page !== 'records' ||
						state.recordsRefreshing ||
						window.scrollY > 0 ||
						e.touches.length !== 1
					) {
						tracking = false
						return
					}
					tracking = true
					startX = e.touches[0].clientX
					startY = e.touches[0].clientY
					currentPull = 0
				},
				{ passive: true }
			)

			el.viewRecords.addEventListener(
				'touchmove',
				(e) => {
					if (!tracking || state.page !== 'records' || state.recordsRefreshing) return
					if (window.scrollY > 0) {
						tracking = false
						setPtrUI({ height: 0, settling: true })
						return
					}
					const dx = e.touches[0].clientX - startX
					const dy = e.touches[0].clientY - startY
					if (dy <= 0 || Math.abs(dx) > Math.abs(dy)) {
						if (currentPull === 0) {
							tracking = false
							return
						}
						currentPull = 0
						setPtrUI({ height: 0, settling: false })
						return
					}
					e.preventDefault()
					currentPull = Math.min(PTR_MAX_PULL, Math.round(dy * 0.45))
					setPtrUI({
						height: currentPull,
						ready: currentPull >= PTR_THRESHOLD,
						refreshing: false,
						settling: false
					})
				},
				{ passive: false }
			)

			const onTouchFinish = () => {
				if (!tracking) return
				tracking = false
				if (currentPull >= PTR_THRESHOLD && !state.recordsRefreshing) {
					fetchRecords({ reset: true, fromPullDown: true })
				} else {
					setPtrUI({ height: 0, ready: false, refreshing: false, settling: true })
				}
				currentPull = 0
			}

			el.viewRecords.addEventListener('touchend', onTouchFinish, { passive: true })
			el.viewRecords.addEventListener('touchcancel', onTouchFinish, { passive: true })
		}

		const disconnectRecordsObserver = () => {
			if (state.recordsObserver) {
				state.recordsObserver.disconnect()
				state.recordsObserver = null
			}
		}

		const setupRecordsObserver = () => {
			disconnectRecordsObserver()
			if (
				state.page !== 'records' ||
				state.records.length === 0 ||
				typeof IntersectionObserver === 'undefined'
			) {
				return
			}
			state.recordsObserver = new IntersectionObserver(
				(entries) => {
					if (
						entries.some((e) => e.isIntersecting) &&
						state.recordsHasMore &&
						!state.recordsLoadError
					) {
						fetchRecords({ reset: false })
					}
				},
				{ rootMargin: '200px 0px' }
			)
			state.recordsObserver.observe(el.recordsSentinel)
		}

		const createRecordCardNode = (item) => {
			const card = document.createElement('article')
			card.className = 'record-card'

			const header = document.createElement('div')
			header.className = 'record-header'

			const platformInfo = document.createElement('div')
			platformInfo.className = 'platform-info'
			const logo = document.createElement('img')
			logo.className = 'platform-logo platform-logo-sm'
			logo.src = getPlatformIcon(item.platform, item.platform_icon)
			logo.alt = item.platform_name || formatPlatformName(item.platform)
			logo.width = 16
			logo.height = 16
			logo.loading = 'lazy'
			const platName = document.createElement('span')
			platName.className = 'platform-name'
			platName.textContent = item.platform_name || formatPlatformName(item.platform)
			platformInfo.append(logo, platName)

			const mediaType = document.createElement('div')
			const isVideo = item.media_type === 'video'
			mediaType.className = 'media-type'
			mediaType.appendChild(createSvgUse(isVideo ? 'i-circle-play' : 'i-image', 'lucide-sm'))
			const mediaText = document.createElement('span')
			mediaText.textContent = isVideo ? '视频' : '图文'
			mediaType.appendChild(mediaText)

			header.append(platformInfo, mediaType)

			const body = document.createElement('div')
			body.className = 'record-body'

			const titleRow = document.createElement('div')
			titleRow.className = 'record-row'
			const titleLabel = document.createElement('span')
			titleLabel.className = 'record-row-label record-row-label-title'
			titleLabel.textContent = '标题'
			const titleCol = document.createElement('div')
			titleCol.className = 'record-title-col'
			const rawTitle = String(item.title || '').trim()
			if (rawTitle) {
				const titleBtn = document.createElement('button')
				titleBtn.type = 'button'
				titleBtn.className = 'record-title-chip'
				titleBtn.title = '点击复制标题'
				const titleText = document.createElement('span')
				titleText.className = 'record-title'
				titleText.textContent = rawTitle
				titleBtn.append(titleText, createSvgUse('i-copy', 'record-title-copy'))
				titleBtn.addEventListener('click', async () => {
					showToast((await copyToClipboard(rawTitle)) ? '已复制标题' : '复制失败')
				})
				titleCol.appendChild(titleBtn)
			} else {
				const emptyTitle = document.createElement('span')
				emptyTitle.className = 'record-title-empty'
				emptyTitle.textContent = '无标题'
				titleCol.appendChild(emptyTitle)
			}
			titleRow.append(titleLabel, titleCol)
			body.appendChild(titleRow)

			const resolvedPlatformName = item.platform_name || formatPlatformName(item.platform)
			const idLabel = getPlatformIdLabel(item.platform, resolvedPlatformName)

			const authorName = String(item.author_name || '').trim()
			const authorId = String(item.author_id || '').trim()
			if (authorName || authorId) {
				const authorRowWrap = document.createElement('div')
				authorRowWrap.className = 'record-row'
				const authorLabel = document.createElement('span')
				authorLabel.className = 'record-row-label record-row-label-author'
				authorLabel.textContent = '作者'
				const authorRow = document.createElement('div')
				authorRow.className = 'record-author'

				const createAuthorChip = (text, copyValue, textClass, tipTitle, toastMsg) => {
					const chip = document.createElement('button')
					chip.type = 'button'
					chip.className = 'author-chip'
					chip.title = tipTitle
					const label = document.createElement('span')
					label.className = textClass
					label.textContent = text
					chip.append(label, createSvgUse('i-copy', 'author-chip-copy'))
					chip.addEventListener('click', async () => {
						showToast((await copyToClipboard(copyValue)) ? toastMsg : '复制失败')
					})
					return chip
				}

				if (authorName) {
					authorRow.appendChild(
						createAuthorChip(
							authorName,
							authorName,
							'author-chip-name',
							'点击复制作者昵称',
							'已复制作者昵称'
						)
					)
				}
				if (authorId) {
					authorRow.appendChild(
						createAuthorChip(
							`@${authorId}`,
							authorId,
							'author-chip-id',
							`点击复制${idLabel}`,
							`已复制${idLabel}`
						)
					)
				}
				authorRowWrap.append(authorLabel, authorRow)
				body.appendChild(authorRowWrap)
			}

			const footer = document.createElement('div')
			footer.className = 'record-footer'
			const timeSpan = document.createElement('span')
			timeSpan.className = 'record-time'
			timeSpan.textContent = formatTime(item.created_at)
			const reparseBtn = document.createElement('button')
			reparseBtn.type = 'button'
			reparseBtn.className = 'btn-reparse'
			const reparseText = document.createElement('span')
			reparseText.textContent = '重新解析'
			reparseBtn.append(createSvgUse('i-zap', 'btn-reparse-icon'), reparseText)
			reparseBtn.addEventListener('click', () => {
				if (!item.url) return
				el.shareInput.value = item.url
				parseVideo()
			})
			footer.append(timeSpan, reparseBtn)

			card.append(header, body, footer)
			return card
		}

		const renderRecordsUI = ({ appended = null } = {}) => {
			const isInitialLoading = state.recordsLoading && state.records.length === 0
			el.recordsSkeleton.hidden = !isInitialLoading

			const isEmpty = !isInitialLoading && state.records.length === 0
			el.recordsEmpty.hidden = !isEmpty
			if (isEmpty) {
				el.recordsEmptyDesc.textContent = state.recordsLoadError
					? '加载失败，请重试'
					: '暂无解析记录'
				el.btnRecordsRetry.hidden = !state.recordsLoadError
			}

			const hasItems = !isInitialLoading && state.records.length > 0
			el.recordsList.hidden = !hasItems
			el.recordsSentinel.hidden = !hasItems

			if (hasItems) {
				if (appended) {
					const frag = document.createDocumentFragment()
					appended.forEach((item) => frag.appendChild(createRecordCardNode(item)))
					el.recordsList.appendChild(frag)
				} else {
					const frag = document.createDocumentFragment()
					state.records.forEach((item) => frag.appendChild(createRecordCardNode(item)))
					el.recordsList.replaceChildren(frag)
				}

				el.recordsMoreLoading.hidden = !state.recordsLoadingMore
				el.btnRecordsMoreRetry.hidden = state.recordsLoadingMore || !state.recordsLoadError
				el.btnRecordsMore.hidden =
					state.recordsLoadingMore || state.recordsLoadError || !state.recordsHasMore
				el.recordsNoMore.hidden =
					state.recordsLoadingMore || state.recordsLoadError || state.recordsHasMore
				setupRecordsObserver()
			}
		}

		const fetchRecords = async ({ reset = true, fromPullDown = false } = {}) => {
			if (reset) {
				state.recordsPage = 1
				state.recordsHasMore = true
				state.recordsLoadError = false
				if (fromPullDown) {
					state.recordsRefreshing = true
					state.recordsLoading = state.records.length === 0
					setPtrUI({ height: 42, refreshing: true, settling: true })
				} else {
					state.records = []
					state.recordsLoading = true
				}
				state.recordsLoadingMore = false
				renderRecordsUI()
			} else {
				if (
					!state.recordsHasMore ||
					state.recordsLoading ||
					state.recordsRefreshing ||
					state.recordsLoadingMore
				) {
					return
				}
				state.recordsLoadError = false
				state.recordsLoadingMore = true
				renderRecordsUI({ appended: [] })
			}

			const reqSeq = ++state.recordsReqSeq
			const targetPage = reset ? 1 : state.recordsPage + 1
			let newlyAppended = null
			let ok = false
			try {
				const res = await fetch(
					`/api/records?page=${targetPage}&pageSize=${RECORDS_PAGE_SIZE}&openid=${encodeURIComponent(getOpenId())}`
				)
				const data = await res.json()
				if (reqSeq !== state.recordsReqSeq) return
				if (res.ok && data.success) {
					ok = true
					const incoming = Array.isArray(data.data) ? data.data : []
					if (reset) {
						state.records = incoming
					} else {
						const existingIds = new Set(state.records.map((r) => r.id))
						newlyAppended = incoming.filter((r) => !existingIds.has(r.id))
						state.records = state.records.concat(newlyAppended)
					}
					state.recordsPage = targetPage
					state.recordsHasMore =
						typeof data.pagination?.hasMore === 'boolean'
							? data.pagination.hasMore
							: incoming.length >= RECORDS_PAGE_SIZE
					state.recordsLoadError = false
				} else {
					state.recordsLoadError = true
					showToast('获取失败')
				}
			} catch {
				if (reqSeq !== state.recordsReqSeq) return
				state.recordsLoadError = true
				showToast('网络错误')
			} finally {
				if (reqSeq === state.recordsReqSeq) {
					state.recordsLoading = false
					state.recordsLoadingMore = false
					if (fromPullDown) {
						resetPtrUI({ showDone: ok })
					}
					renderRecordsUI({ appended: reset ? null : newlyAppended || [] })
				}
			}
		}

		// ── 事件绑定 ──
		el.btnBack.addEventListener('click', () => goToPage('index'))
		el.btnHistory.addEventListener('click', () => goToPage('records'))
		el.btnAbout.addEventListener('click', openAboutDialog)
		el.btnParse.addEventListener('click', parseVideo)

		el.btnPaste.addEventListener('click', async () => {
			try {
				if (navigator.clipboard && navigator.clipboard.readText) {
					const text = await navigator.clipboard.readText()
					if (text) {
						el.shareInput.value = text
						parseVideo()
						return
					}
				}
				showToast('获取剪贴板失败')
			} catch {
				showToast('获取剪贴板失败')
			}
		})

		el.btnClear.addEventListener('click', () => {
			if (!el.shareInput.value.trim()) {
				showToast('输入框已经是空的')
				return
			}
			el.shareInput.value = ''
			el.shareInput.focus()
		})

		if (el.exampleList) {
			el.exampleList.addEventListener('click', (e) => {
				const btn = e.target.closest('[data-example-text]')
				if (!btn) return
				const text = btn.dataset.exampleText
				if (!text) return
				el.shareInput.value = text
				parseVideo()
			})
		}

		const openMpQrcodePreview = () => {
			const src = el.mpQrcodeImg?.currentSrc || el.mpQrcodeImg?.getAttribute('src')
			if (src) previewImage(src)
		}
		if (el.btnMpQrcode) {
			el.btnMpQrcode.addEventListener('click', openMpQrcodePreview)
		}
		if (el.btnMpQrcodeDownload) {
			el.btnMpQrcodeDownload.addEventListener('click', (e) => {
				if (/MicroMessenger/i.test(navigator.userAgent)) {
					e.preventDefault()
					openMpQrcodePreview()
					showToast('微信内请长按二维码识别或保存', 2500)
					return
				}
				showToast('正在下载二维码，可在微信扫一扫相册识别', 2500)
			})
		}
		if (el.btnMpCopyName) {
			el.btnMpCopyName.addEventListener('click', () =>
				copyWithToast('天天下载', '已复制「天天下载」，去微信搜索打开')
			)
		}

		el.detailAvatarBtn.addEventListener('click', () =>
			previewImage(state.parseResult?.author?.avatar)
		)
		el.detailAuthorName.addEventListener('click', () =>
			copyWithToast(state.parseResult?.author?.nickname, '已复制作者昵称')
		)
		el.detailAuthorId.addEventListener('click', () => {
			const res = state.parseResult || {}
			const pName = res.platform_name || formatPlatformName(res.platform)
			copyWithToast(res.author?.author_id, `已复制${getPlatformIdLabel(res.platform, pName)}`)
		})
		el.detailTitleBtn.addEventListener('click', () =>
			copyWithToast(state.projectTitle, '已复制标题')
		)
		el.detailDescBtn.addEventListener('click', () =>
			copyWithToast(state.projectDesc, '已复制内容')
		)
		el.tabVideo.addEventListener('click', () => switchDetailTab('video'))
		el.tabCover.addEventListener('click', () => switchDetailTab('cover'))
		el.tabImages.addEventListener('click', () => switchDetailTab('images'))
		el.tabCopy.addEventListener('click', () => switchDetailTab('copy'))
		el.detailCoverBtn.addEventListener('click', () =>
			previewImage(state.parseResult?.project?.cover)
		)
		el.btnSaveCover.addEventListener('click', downloadCover)

		document.querySelectorAll('[data-stat-key]').forEach((btn) => {
			btn.addEventListener('click', () => {
				const key = btn.dataset.statKey
				const label = btn.dataset.statLabel || ''
				const val = state.parseResult?.statistics?.[key] ?? 0
				openModal({
					title: `${label}数据`,
					paragraphs: [`${val} 次`],
					centered: true,
					confirmText: '知道了'
				})
			})
		})

		el.btnSelectAll.addEventListener('click', () => {
			const nextVal = !state.imageList.every((item) => item.selected)
			state.imageList.forEach((item) => {
				item.selected = nextVal
			})
			syncImageSelectionUI()
		})

		el.btnDownload.addEventListener('click', () => {
			if (state.parseResult?.project?.type === 'video') {
				downloadVideo()
			} else {
				downloadImages()
			}
		})

		el.btnRecordsRetry.addEventListener('click', () => fetchRecords({ reset: true }))
		el.btnRecordsMoreRetry.addEventListener('click', () => fetchRecords({ reset: false }))
		el.btnRecordsMore.addEventListener('click', () => fetchRecords({ reset: false }))

		initRecordsPullToRefresh()

		window.addEventListener('hashchange', () => {
			const hash = window.location.hash.replace('#', '').split('?')[0]
			if (hash === 'records' && state.page !== 'records') {
				goToPage('records', { updateHash: false })
			} else if (hash === 'detail' && state.parseResult && state.page !== 'detail') {
				goToPage('detail', { updateHash: false })
			} else if ((!hash || hash === 'index') && state.page !== 'index') {
				goToPage('index', { updateHash: false })
			}
		})

		// ── 初始化启动 ──
		setupDialogLightDismissFallback()

		const urlParams = new URLSearchParams(window.location.search)
		let paramShareText = urlParams.get('shareText')
		if (!paramShareText && window.location.hash.includes('shareText=')) {
			const hashParts = window.location.hash.split('?')
			if (hashParts[1]) {
				paramShareText = new URLSearchParams(hashParts[1]).get('shareText')
			}
		}

		if (paramShareText) {
			el.shareInput.value = paramShareText
			showToast('检测到分享链接，正在自动解析...')
			setTimeout(() => parseVideo(), 300)
		} else {
			const hash = window.location.hash.replace('#', '').split('?')[0]
			if (hash === 'records') {
				goToPage('records', { updateHash: false })
			}
		}
	}

	if (document.readyState === 'loading') {
		document.addEventListener('DOMContentLoaded', initApp, { once: true })
	} else {
		initApp()
	}
})()
