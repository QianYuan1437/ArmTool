# ArmTool

面向设备调试和具身智能团队的离线机械臂运动学工作台。Windows、Ubuntu 和 Android 共用模型、求解器和三维视口。

[项目介绍](https://qianyuan1437.github.io/ArmTool/) · [在线工作台](https://qianyuan1437.github.io/ArmTool/studio/) · [下载安装包](https://github.com/QianYuan1437/ArmTool/releases/latest)

## 使用

1. 从 Panda、xMate SR3 或自定义模型开始。拖动关节滑条检查 FK，也可精确输入或点击加减按钮微调 1° 或 1 mm。三维视图支持旋转、平移和缩放，可切换立体、正视、侧视、俯视，或用右上角「适配视图」重新取景。
2. 在「目标位姿 · IK」输入世界坐标位置（mm）及固定轴 Roll、Pitch、Yaw（度，旋转矩阵 Rz Ry Rx）。求解后检查位置与姿态残差。未收敛时保留原位姿。
3. 每个模型初始有两个示例路径点，可直接清空。路径点编辑支持撤销和重做，最多回退 50 步。删除示例或记录当前关节，按顺序生成关节空间轨迹。每段停止后再进入下一段，时长控制适用于所有关节。仿真支持暂停、拖动时间轴、三维 TCP 路径和 CSV 导出，CSV 采用米、弧度、秒和行主序旋转矩阵。

Panda 和 SR3 分开在本机保存路径点，重新打开后仍可使用。关节位置、目标输入、撤销历史仅在当前会话保留。切换到内置模型后，可通过模型列表返回最近导入的 DH 或 URDF，URDF 各末端连杆分别保留路径点。导入新的自定义模型将替换上一个，关闭工作台会释放导入文件。需要留存时请先导出 CSV。

设置页可预览浅色、深色或跟随系统，选择八种主题色和舒适、紧凑两档布局。「恢复默认外观」恢复跟随系统、钴蓝、主题色调和舒适布局，保留网格、轨迹、日志、计算后端和路径点。桌面端还可以直接应用适合当前屏幕的常用窗口尺寸。

打开设置会暂停回放，返回原页面可继续播放。切换 FK/IK、修改计算后端或手动改动关节将重置时间轴。设置中可隐藏操作日志，警告仍会短暂显示。

目标编辑支持指定六维位姿、随机采样可达位姿、直接拖动目标坐标轴或旋转环。开启实时求解可让关节跟随拖动。拖动右下角视角球或使用方向键可旋转相机。设置中的外观、网格、轨迹和计算后端会保存在当前设备。

Android 通过底部导航切换 FK、IK 和设置，竖屏优先显示三维视图。桌面宽窗口使用顶部导航，窄窗口切换到底部导航，也可按 Ctrl+1、Ctrl+2、Ctrl+3 切换页面。在 IK 的目标轨迹面板选择「到目标的关节轨迹」可从求解前姿态回放至目标，选择「求解迭代过程」可查看所选求解器的真实关节迭代，时间轴按配置时长分配展示时间。两种回放均支持暂停、定位和导出。底部日志栏显示最近一条匹配的记录，点击展开或收起。最多保留 200 条记录，支持筛选警告。桌面设置可修改窗口宽高，尺寸单位为逻辑像素；退出时保存普通窗口尺寸和最大化状态。拖动标题栏可移动窗口，右上角提供本次会话置顶、最小化、最大化和关闭按钮。「设置 → 应用操作」提供立即最小化和退出按钮。升级会沿用旧版本已保存的关闭偏好。

桌面端在设置中点击「检查更新」才会查询 GitHub 稳定版，失败后尝试 Pages 的版本缓存。检查过程不上传工作台数据，也不会自动安装。Android 和网页端提供下载页入口。Android 在后台写入 CSV，保存结果由系统提示显示。HTP 单批等待超过 30 秒会解锁工作台，可手动改用 CPU 重试。

Windows 安装向导可选择目录、桌面和开始菜单快捷方式。Pages 项目介绍内可切换两个原项目的嵌入演示，在线工作台位于 `studio/`。本地通过 `npm run build:pages` 生成整个站点到 `site-dist/`。

## 模型输入

标准 DH 每行六列，依次为 a（米）、α（度）、d（米）、θ 偏置（度）、关节角下限和上限（度）。应用按 Rz(θ+q) Tz(d) Tx(a) Rx(α) 构造旋转关节，支持 1–32 个自由度。

URDF 支持 revolute、prismatic、continuous 和 fixed。分支树可选择根至叶端的求解链。continuous 在当前界面使用 ±π 的单圈范围。移动关节从米换算成界面上的 mm。耦合 mimic、浮动关节和闭环会给出错误。几何支持 box、sphere、cylinder、STL、OBJ、DAE 和 glTF。随 URDF 一次多选所需资源。重名且路径不可区分的网格或缺失文件会显示名称并叠加运动链。可视几何不参与碰撞计算。

## 计算后端

| 后端 | 执行范围 | 使用条件 |
| --- | --- | --- |
| CPU | Float64 FK、Jacobian、七种经典 IK 和轨迹采样 | 所有平台。移动关节使用 Jacobian 类逆解 |
| GPU | WebGL2 浮点着色器批量计算串联变换，用于 IK 候选评分与轨迹 FK | 支持浮点渲染目标的驱动。高性能和节能偏好由系统映射到适配器；运行后显示驱动返回的设备名 |
| 骁龙 NPU | ONNX Runtime QNN HTP，以 64 个样本为一批，在 HTP 上计算串联齐次矩阵积 | Android arm64、可加载的 Qualcomm HTP/FastRPC 驱动及 FP16 算子支持。SDK 或 SoC 名称本身不作为可用性证明 |

CPU 负责组装各关节的局部变换、控制算法和最终 IK 精修。加速后端每批抽查首尾样本与 CPU FK 的偏差。HTP 图禁用 CPU EP 回退，运行失败时界面提供错误信息，可手动切换后端。耗时包括数据准备、调度、精修或回读，高延迟的小任务可能在 CPU 上更快。实际机型支持和加速比需要用同一模型、路径、系统版本和驱动测量。

## 构建与分支

需要 Node.js 22（22.12+）及 npm。开发运行 `npm ci`、`npm run dev`，测试运行 `npm test`。生产资源用 `npm run build` 生成。Electron 打包前须有 dist；Android 工程同样读取 dist，使用 JDK 17 和 Gradle Wrapper。

工作流对 develop、main 和 PR 运行数值回归、网页构建和三端打包。develop 用于集成，main 用于稳定发布，后续功能通过 feature 分支和 PR 合入。main 自动部署 GitHub Pages。发布时同步 package.json、锁文件和 Android 版本（versionCode 递增），再从稳定提交创建 vX.Y.Z 标签。Actions 生成 Windows x64 NSIS、Ubuntu 24.04 x64 DEB、Android arm64 签名 APK 和 SHA256SUMS.txt。发布后在 main 的 Actions 运行中重跑 pages 作业，刷新 latest.json 稳定版缓存。若原工作流使用固定产物名或产物已过期，可在 main 手动触发一次 Build and release 工作流。Android 正式签名由 ARM_SIGN_KEY 和 ARM_SIGN_PASSWORD 仓库 Secrets 提供。

NPU 图的生成与参考验算脚本在 tools/build_qnn_graph.py（onnx 1.17、NumPy）。APK 内置已生成的图。QNN 库来自 Maven 的 ONNX Runtime Android QNN 1.22.0 及其锁定的 Qualcomm QNN Runtime 2.33.0 依赖。

## 来源与适用范围

运动学与机器人模型来自 [IK-Show](https://github.com/QianYuan1437/IK-Show)，轨迹曲线来自 [RC-Show](https://github.com/QianYuan1437/RC-Show)。交互参考 [VideoRotator](https://github.com/QianYuan1437/VideoRotator)，Android HTP 加载和 DSP 搜索路径参考 [local-dream](https://github.com/xororz/local-dream)。来源版本与模型许可见 NOTICE.md。

本版仿真覆盖几何运动学和关节空间插值。轨迹结果尚不包含动力学、碰撞、速度/力矩安全检查或实机控制指令。
