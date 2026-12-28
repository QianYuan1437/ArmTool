# 来源
IK-Show 的运动学、线性代数、逆解及 Panda / xMate SR3 模型取自 bbba7e96b7f97b9edcc5980a3275195782b386f9。RC-Show 的轨迹曲线取自 9618e926ed7b4feb7dc5c9fe1246b86544ace4b5。源代码沿用 MIT 许可。各模型许可随模型分发，见 public/models 下对应的 LICENSE.txt。Gradle Wrapper 来自 VideoRotator，Gradle 按 Apache License 2.0 分发。

## 逆动力学数据

- Panda 采用 [MuJoCo Menagerie 的 Panda 模型](https://github.com/google-deepmind/mujoco_menagerie/blob/0b8773ab17a2472e819ac366cd9f73d4df352435/franka_emika_panda/panda.xml) 的质量、质心和惯量参数，转为连杆坐标系下的矩阵。手爪按闭合固定在末轴。
- xMate SR3 采用 [RokaeRobot 的 xMateSR3 模型](https://github.com/RokaeRobot/rokae_ros2/blob/d6a508c38513d4c39b2f10f14275d0e26df7fb43/rokae_description/urdf/xMateSR3.urdf.xacro) 的惯性参数，已核对关节原点和轴方向。
- 两组参数均转换到各自的 robot.json，沿用随模型分发的 Apache-2.0 许可。
