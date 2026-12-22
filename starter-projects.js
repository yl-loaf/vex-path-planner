// starter-projects.js - The files a new project starts with, one set per library.
// They are laid over the library's own example project (each README.md has the steps),
// so they leave out the Makefile, project.pros and library headers that come with it.
(function (global) {
  "use strict";

  global.StarterProjects = {
    lemlib: {
      "src/autons.cpp": `// autons.cpp - Autonomous routines (LemLib)
#include "main.h"
#include "robot-config.h"
#include "subsystems.hpp"

void red_rush_auton() {
    chassis.setPose(-60, -60, 0);
    intake.move(127);

    // Drive to the goal and clamp it 12 inches into the move
    chassis.moveToPoint(-24, -24, 2000, {.maxSpeed = 115, .earlyExitRange = 2});
    chassis.waitUntil(12);
    clamp_piston.set_value(true);

    // Back in to the scoring position, then face the corner
    chassis.moveToPose(0, 48, 90, 2500, {.forwards = false, .lead = 0.5});
    chassis.turnToHeading(180, 1500, {.maxSpeed = 100});
}

void blue_solo_awp() {
    chassis.setPose(60, -60, 0);
    intake.move(127);
    chassis.moveToPoint(24, -24, 2200, {.maxSpeed = 110});
    chassis.waitUntilDone();
    clamp_piston.set_value(true);
    chassis.turnToHeading(270, 1400);
}

void skills_auton() {
    chassis.setPose(-60, 0, 90);
    intake.move(127);
    chassis.moveToPoint(-48, 0, 1800);
    chassis.waitUntilDone();
    clamp_piston.set_value(true);
    chassis.turnToHeading(0, 1200);
}
`,

      "src/main.cpp": `// main.cpp - Competition callbacks
#include "main.h"
#include "robot-config.h"
#include "subsystems.hpp"

// Routines in src/autons.cpp
extern void red_rush_auton();
extern void blue_solo_awp();
extern void skills_auton();

void initialize() {
    chassis.calibrate(); // keep the robot still: calibrates the inertial sensor

    // Prints battery and position over USB
    static pros::Task telemetry_task([] {
        while (true) {
            printf("[BATT] %.2fV %d%%\\n", pros::battery::get_voltage() / 1000.0, (int)pros::battery::get_capacity());
            lemlib::Pose pose = chassis.getPose();
            printf("ODOM: X=%.2f Y=%.2f H=%.2f\\n", pose.x, pose.y, pose.theta);
            pros::delay(2000);
        }
    });
}

void disabled() {}

void competition_initialize() {}

void autonomous() {
    red_rush_auton();
}

void opcontrol() {
    pros::Controller master(pros::E_CONTROLLER_MASTER);
    bool clamped = false;
    while (true) {
        chassis.arcade(master.get_analog(pros::E_CONTROLLER_ANALOG_LEFT_Y),
                       master.get_analog(pros::E_CONTROLLER_ANALOG_RIGHT_X));

        if (master.get_digital(pros::E_CONTROLLER_DIGITAL_R1)) setIntake(127);
        else if (master.get_digital(pros::E_CONTROLLER_DIGITAL_R2)) setIntake(-127);
        else setIntake(0);

        if (master.get_digital_new_press(pros::E_CONTROLLER_DIGITAL_L1)) {
            clamped = !clamped;
            setClamp(clamped);
        }

        pros::delay(10);
    }
}
`,

      "src/robot-config.cpp": `// robot-config.cpp - Ports, drivetrain dimensions and PID gains
#include "main.h"
#include "robot-config.h"

// Drivetrain: a negative port reverses that motor
pros::MotorGroup left_motors({1, 2, 3}, pros::MotorGearset::blue);
pros::MotorGroup right_motors({-11, -12, -13}, pros::MotorGearset::blue);

// Mechanisms
pros::Motor intake(7, pros::MotorGearset::blue);
pros::Motor lift(8, pros::MotorGearset::green);
pros::adi::DigitalOut clamp_piston('A', false);
pros::adi::DigitalIn limit_switch('D');

// Sensors
pros::Imu imu(10);
pros::Rotation horiz_tracker(9);

// Horizontal tracking wheel: a negative offset is behind the tracking center
lemlib::TrackingWheel horiz_wheel(&horiz_tracker, lemlib::Omniwheel::NEW_2, -2.5);

lemlib::Drivetrain drivetrain(
    &left_motors,
    &right_motors,
    12.0, // track width (in)
    lemlib::Omniwheel::NEW_325, // wheel diameter (in)
    600.0, // wheel rpm
    2.0 // horizontal drift: 2 for omni wheels, about 8 with traction wheels
);

lemlib::ControllerSettings lateral_controller(
    8.0, // kP
    0.0, // kI
    30.0, // kD
    3.0, // anti-windup
    1.0, // small error range (in)
    100, // small error timeout (ms)
    3.0, // large error range (in)
    500, // large error timeout (ms)
    0 // slew (0 = off)
);

lemlib::ControllerSettings angular_controller(
    2.0, // kP
    0.0, // kI
    10.0, // kD
    3.0, // anti-windup
    1.0, // small error range (deg)
    100, // small error timeout (ms)
    3.0, // large error range (deg)
    500, // large error timeout (ms)
    0 // slew (0 = off)
);

lemlib::OdomSensors sensors(
    nullptr, // vertical tracking wheel 1 (none: uses the drive motors)
    nullptr, // vertical tracking wheel 2
    &horiz_wheel, // horizontal tracking wheel 1
    nullptr, // horizontal tracking wheel 2
    &imu // inertial sensor
);

lemlib::Chassis chassis(drivetrain, lateral_controller, angular_controller, sensors);
`,

      "include/robot-config.h": `// robot-config.h - Devices and the LemLib chassis
#pragma once
#include "main.h"
#include "lemlib/api.hpp"

// Drivetrain
extern pros::MotorGroup left_motors;
extern pros::MotorGroup right_motors;

// Mechanisms
extern pros::Motor intake;
extern pros::Motor lift;
extern pros::adi::DigitalOut clamp_piston;
extern pros::adi::DigitalIn limit_switch;

// Sensors
extern pros::Imu imu;
extern pros::Rotation horiz_tracker;

// LemLib
extern lemlib::Drivetrain drivetrain;
extern lemlib::ControllerSettings lateral_controller;
extern lemlib::ControllerSettings angular_controller;
extern lemlib::OdomSensors sensors;
extern lemlib::Chassis chassis;
`,

      "include/main.h": `// main.h - included by every source file in a PROS project
#ifndef _PROS_MAIN_H_
#define _PROS_MAIN_H_

#define PROS_USE_SIMPLE_NAMES
#define PROS_USE_LITERALS

#include "api.h"
#include "lemlib/api.hpp"


// PROS only calls these if they have C linkage, so keep the extern "C" block
#ifdef __cplusplus
extern "C" {
#endif
void autonomous(void);
void initialize(void);
void disabled(void);
void competition_initialize(void);
void opcontrol(void);
#ifdef __cplusplus
}
#endif

#endif // _PROS_MAIN_H_
`,

      "include/subsystems.hpp": `// subsystems.hpp - Helpers for the mechanisms
#pragma once
#include "main.h"

void setIntake(int speed); // -127 to 127
void setClamp(bool clamped);
void setLift(double degrees);
`,

      "README.md": `# Building this project (LemLib)

These are your robot's own source files. PROS and LemLib supply the rest.

1. Install [PROS](https://pros.cs.purdue.edu/), then make a project: \`pros conductor new my-robot v5\`
2. Inside it, add LemLib: \`pros conductor add-depot LemLib https://raw.githubusercontent.com/LemLib/LemLib/depot/stable.json\`, then \`pros conductor apply LemLib\`
3. Copy \`src\` and \`include\` from this folder over the project's folders.
4. Set your ports and dimensions in \`src/robot-config.cpp\`.
5. Run \`pros make\`, then \`pros upload\`.

Checked with LemLib 0.5.6 on PROS 4.
`,

      "src/subsystems.cpp": `// subsystems.cpp - Helpers for the mechanisms
#include "main.h"
#include "robot-config.h"
#include "subsystems.hpp"

void setIntake(int speed) {
    intake.move(speed);
}

void setClamp(bool clamped) {
    clamp_piston.set_value(clamped);
}

void setLift(double degrees) {
    lift.move_absolute(degrees, 100);
}
`,
    },
    ez_template: {
      "src/autons.cpp": `// autons.cpp - Autonomous routines (EZ-Template)
#include "main.h"
#include "robot-config.h"
#include "subsystems.hpp"

const int DRIVE_SPEED = 110;
const int TURN_SPEED = 90;
const int SWING_SPEED = 110;

void red_rush_auton() {
    chassis.odom_xyt_set(-60_in, -60_in, 0_deg);
    intake.move(127);

    // Drive to the goal and clamp it 12 inches into the move
    chassis.pid_odom_set({{-24_in, -24_in}, ez::fwd, DRIVE_SPEED});
    chassis.pid_wait_until(12_in);
    clamp_piston.set_value(true);
    chassis.pid_wait();

    // Back in to the scoring position, then face the corner
    chassis.pid_odom_set({{0_in, 48_in, 90_deg}, ez::rev, 95});
    chassis.pid_wait();
    chassis.pid_turn_set(180_deg, TURN_SPEED);
    chassis.pid_wait();
}

void blue_solo_awp() {
    chassis.odom_xyt_set(60_in, -60_in, 0_deg);
    intake.move(127);
    chassis.pid_odom_set({{24_in, -24_in}, ez::fwd, DRIVE_SPEED});
    chassis.pid_wait();
    clamp_piston.set_value(true);
    chassis.pid_turn_set(270_deg, TURN_SPEED);
    chassis.pid_wait();
}

void skills_auton() {
    chassis.odom_xyt_set(-60_in, 0_in, 90_deg);
    intake.move(127);
    chassis.pid_drive_set(24_in, DRIVE_SPEED);
    chassis.pid_wait();
    clamp_piston.set_value(true);
    chassis.pid_swing_set(ez::LEFT_SWING, 0_deg, SWING_SPEED);
    chassis.pid_wait();
}
`,

      "src/main.cpp": `// main.cpp - Competition callbacks
#include "main.h"
#include "robot-config.h"
#include "subsystems.hpp"

// Routines in src/autons.cpp
extern void red_rush_auton();
extern void blue_solo_awp();
extern void skills_auton();

void initialize() {
    pros::delay(500); // let the legacy ports configure
    chassis.opcontrol_curve_buttons_toggle(true);
    default_constants();
    chassis.initialize(); // keep the robot still: calibrates the inertial sensor
}

void disabled() {}

void competition_initialize() {}

void autonomous() {
    chassis.pid_targets_reset();
    chassis.drive_imu_reset();
    chassis.drive_sensor_reset();
    chassis.drive_brake_set(pros::E_MOTOR_BRAKE_HOLD);
    red_rush_auton();
}

void opcontrol() {
    chassis.drive_brake_set(pros::E_MOTOR_BRAKE_COAST);
    bool clamped = false;
    while (true) {
        chassis.opcontrol_arcade_standard(ez::SPLIT);

        if (master.get_digital(pros::E_CONTROLLER_DIGITAL_R1)) setIntake(127);
        else if (master.get_digital(pros::E_CONTROLLER_DIGITAL_R2)) setIntake(-127);
        else setIntake(0);

        if (master.get_digital_new_press(pros::E_CONTROLLER_DIGITAL_L1)) {
            clamped = !clamped;
            setClamp(clamped);
        }

        pros::delay(ez::util::DELAY_TIME);
    }
}
`,

      "src/robot-config.cpp": `// robot-config.cpp - Ports, drivetrain dimensions and PID constants
#include "main.h"
#include "robot-config.h"

// Mechanisms
pros::Motor intake(17, pros::MotorGearset::blue);
pros::Motor lift(18, pros::MotorGearset::green);
pros::adi::DigitalOut clamp_piston('A', false);
pros::adi::DigitalIn limit_switch('D');

// Drivetrain: a negative port reverses that motor
ez::Drive chassis(
    {1, 2, 3}, // left motors
    {-11, -12, -13}, // right motors
    10, // inertial sensor port
    3.25, // wheel diameter (in)
    600 // wheel rpm
);

void default_constants() {
    // P, I, D and the error where I starts
    chassis.pid_drive_constants_set(20.0, 0.0, 100.0);
    chassis.pid_heading_constants_set(11.0, 0.0, 20.0);
    chassis.pid_turn_constants_set(3.0, 0.05, 20.0, 15.0);
    chassis.pid_swing_constants_set(6.0, 0.0, 65.0);
    chassis.pid_odom_angular_constants_set(6.5, 0.0, 52.5);
    chassis.pid_odom_boomerang_constants_set(5.8, 0.0, 32.5);

    // When a motion counts as finished
    chassis.pid_turn_exit_condition_set(90_ms, 3_deg, 250_ms, 7_deg, 500_ms, 500_ms);
    chassis.pid_swing_exit_condition_set(90_ms, 3_deg, 250_ms, 7_deg, 500_ms, 500_ms);
    chassis.pid_drive_exit_condition_set(90_ms, 1_in, 250_ms, 3_in, 500_ms, 500_ms);
    chassis.pid_odom_turn_exit_condition_set(90_ms, 3_deg, 250_ms, 7_deg, 500_ms, 750_ms);
    chassis.pid_odom_drive_exit_condition_set(90_ms, 1_in, 250_ms, 3_in, 500_ms, 750_ms);
    chassis.pid_turn_chain_constant_set(3_deg);
    chassis.pid_swing_chain_constant_set(5_deg);
    chassis.pid_drive_chain_constant_set(3_in);

    // Acceleration limits
    chassis.slew_turn_constants_set(3_deg, 70);
    chassis.slew_drive_constants_set(3_in, 70);
    chassis.slew_swing_constants_set(3_in, 80);

    // Odometry motions
    chassis.odom_turn_bias_set(0.9);
    chassis.odom_look_ahead_set(7_in);
    chassis.odom_boomerang_distance_set(16_in);
    chassis.odom_boomerang_dlead_set(0.625);

    // Turn the short way round. The planner's turns and swings expect this.
    chassis.pid_angle_behavior_set(ez::shortest);
}
`,

      "include/robot-config.h": `// robot-config.h - Devices and the EZ-Template chassis
#pragma once
#include "main.h"

// Mechanisms (EZ-Template defines its own clamp(), so the piston can't be called "clamp")
extern pros::Motor intake;
extern pros::Motor lift;
extern pros::adi::DigitalOut clamp_piston;
extern pros::adi::DigitalIn limit_switch;

extern ez::Drive chassis;

void default_constants();
`,

      "include/main.h": `// main.h - included by every source file in a PROS project
#ifndef _PROS_MAIN_H_
#define _PROS_MAIN_H_

#define PROS_USE_SIMPLE_NAMES
#define PROS_USE_LITERALS

#include "api.h"
#include "EZ-Template/api.hpp"

using namespace okapi::literals; // 24_in, 90_deg, 250_ms

// PROS only calls these if they have C linkage, so keep the extern "C" block
#ifdef __cplusplus
extern "C" {
#endif
void autonomous(void);
void initialize(void);
void disabled(void);
void competition_initialize(void);
void opcontrol(void);
#ifdef __cplusplus
}
#endif

#endif // _PROS_MAIN_H_
`,

      "include/subsystems.hpp": `// subsystems.hpp - Helpers for the mechanisms
#pragma once
#include "main.h"

void setIntake(int speed); // -127 to 127
void setClamp(bool clamped);
void setLift(double degrees);
`,

      "README.md": `# Building this project (EZ-Template)

These are your robot's own source files. The EZ-Template example project supplies the rest.

1. Install [PROS](https://pros.cs.purdue.edu/) and download the example project from the [EZ-Template releases](https://github.com/EZ-Robotics/EZ-Template/releases).
2. Copy \`src\` and \`include\` from this folder over the example project's folders.
3. Set your ports and dimensions in \`src/robot-config.cpp\`.
4. Run \`pros make\`, then \`pros upload\`.

Checked with EZ-Template 3.2.2 on PROS 4.
`,

      "src/subsystems.cpp": `// subsystems.cpp - Helpers for the mechanisms
#include "main.h"
#include "robot-config.h"
#include "subsystems.hpp"

void setIntake(int speed) {
    intake.move(speed);
}

void setClamp(bool clamped) {
    clamp_piston.set_value(clamped);
}

void setLift(double degrees) {
    lift.move_absolute(degrees, 100);
}
`,
    },
    rw_template: {
      "src/autons.cpp": `// autons.cpp - Autonomous routines (RW-Template)
#include "vex.h"
#include "motor-control.h"

void red_rush_auton() {
    setPose(-60, -60, 0);
    intake.spin(fwd, 12, volt);

    // Drive to the goal and clamp it 12 inches into the move
    runAsync([]{ moveToPoint(-24, -24, 1, 2000); });
    waitUntilTraveled(12);
    clamp_piston.set(true);

    // Back in to the scoring position, then face the corner
    boomerang(0, 48, -1, 90, 0.5, 2500);
    turnToAngle(180, 1500);
    driveTo(24, 1500);
}

void blue_solo_awp() {
    setPose(60, -60, 0);
    intake.spin(fwd, 12, volt);
    moveToPoint(24, -24, 1, 2200);
    clamp_piston.set(true);
    turnToAngle(270, 1400);
}

void skills_auton() {
    setPose(-60, 0, 90);
    intake.spin(fwd, 12, volt);
    driveTo(24, 1600);
    clamp_piston.set(true);
    swing(0, 1, 1400);
}
`,

      "custom/src/user.cpp": `// user.cpp - Driver control, setup and the auton selector for RW-Template (custom/src/user.cpp)
#include "vex.h"
#include "motor-control.h"
#include "driver-control.h"
#include "auton-selector.h"
#include "drive-log.h"
#include "../custom/include/autonomous.h"
#include "../custom/include/robot-config.h"

// Routines in src/autons.cpp
extern void red_rush_auton();
extern void blue_solo_awp();
extern void skills_auton();

// Modify autonomous, driver, or pre-auton code below

void runAutonomous() {
  // Runs the routine picked on the Brain screen (or with the controller arrows while disabled).
  // Add routines to the list in runPreAutonomous() below.
  runSelectedAuton();
}

// controller_1 input variables (snake_case)
int ch1, ch2, ch3, ch4;
bool l1, l2, r1, r2;
bool button_a, button_b, button_x, button_y;
bool button_up_arrow, button_down_arrow, button_left_arrow, button_right_arrow;
int chassis_flag = 0;

void runDriver() {
  stopChassis(coast);
  heading_correction = false;
  while (true) {
    // [-100, 100] for controller stick axis values
    ch1 = controller_1.Axis1.position();
    ch2 = controller_1.Axis2.position();
    ch3 = controller_1.Axis3.position();
    ch4 = controller_1.Axis4.position();

    // true/false for controller button presses
    l1 = controller_1.ButtonL1.pressing();
    l2 = controller_1.ButtonL2.pressing();
    r1 = controller_1.ButtonR1.pressing();
    r2 = controller_1.ButtonR2.pressing();
    button_a = controller_1.ButtonA.pressing();
    button_b = controller_1.ButtonB.pressing();
    button_x = controller_1.ButtonX.pressing();
    button_y = controller_1.ButtonY.pressing();
    button_up_arrow = controller_1.ButtonUp.pressing();
    button_down_arrow = controller_1.ButtonDown.pressing();
    button_left_arrow = controller_1.ButtonLeft.pressing();
    button_right_arrow = controller_1.ButtonRight.pressing();

    // default tank drive or replace it with your preferred driver code here:
    driverTank(ch3, ch2);
    // Arcade on the left stick:           driverArcade(ch3, ch4);
    // Split arcade (left fwd, right turn): driverArcade(ch3, ch1);
    // X-drive, mecanum or H-drive:         driverHolonomic(ch3, ch4, ch1);  or driverFieldCentric(ch3, ch4, ch1);
    // Tune feel with driver_curve and driver_deadband in custom/src/robot-config.cpp

    wait(10, msec);
  }
}

void runPreAutonomous() {
    // Initializing Robot Configuration. DO NOT REMOVE!
  vexcodeInit();

  // Calibrate inertial sensor
  inertial_sensor.calibrate();

  // Wait for the Inertial Sensor to calibrate
  while (inertial_sensor.isCalibrating()) {
    wait(10, msec);
  }

  // X-drive or mecanum: useHolonomicDrive(left_front, right_front, left_back, right_back);
  // H-drive: useHDrive(strafe_motor);   (see the docs: Guide > Drive Types)

  // odom tracking (picks the setup from using_horizontal_tracker / using_vertical_tracker)
  startOdometry();

  // Optional: MCL uses the distance sensors to keep odometry from drifting while driving.
  // Needs field-centered coordinates, so start each auton with setPose() at the real field position.
  // startMcl();

  // Autonomous routines for the selector, in the order they appear on the Brain screen
  addAuton("red_rush_auton", red_rush_auton);
  addAuton("blue_solo_awp", blue_solo_awp);
  addAuton("skills_auton", skills_auton);
  startAutonSelector();
}
`,

      "custom/src/robot-config.cpp": `// robot-config.cpp - Ports, dimensions and PID gains for RW-Template (custom/src/robot-config.cpp)
#include "vex.h"

using namespace vex;
using signature = vision::signature;
using code = vision::code;

// A global instance of brain used for printing to the V5 Brain screen
brain  Brain;

// VEXcode device constructors
controller controller_1 = controller(primary);

// IMPORTANT: Remember to modify the example motors according to the guide.
// Also remember to add respective device declarations to custom/include/robot-config.h
// Format: motor(port, gearSetting, reversed)
// gearSetting is one of the following: ratio36_1(red), ratio18_1(green), ratio6_1(blue)
// all chassis motors should be reversed appropriately so that they spin vertical when given a positive voltage input
// such as driveChassis(12, 12)
// Override (2026-27) rule R11 caps drivetrain motors at 55W total, e.g. 4 x 11W, 5 x 11W, or 4 x 11W + 2 x 5.5W.
// Drive encoder readings come from the FIRST motor in each motor_group, so with mixed motors
// list an 11W motor first and set wheel_distance_in for that motor's gearing.
motor left_chassis1 = motor(PORT1, ratio6_1, true);
motor left_chassis2 = motor(PORT2, ratio6_1, true);
motor left_chassis3 = motor(PORT3, ratio6_1, false);
motor_group left_chassis = motor_group(left_chassis1, left_chassis2, left_chassis3);
motor right_chassis1 = motor(PORT4, ratio6_1, false);
motor right_chassis2 = motor(PORT5, ratio6_1, false);
motor right_chassis3 = motor(PORT6, ratio6_1, true);
motor_group right_chassis = motor_group(right_chassis1, right_chassis2, right_chassis3);
// X-drive, mecanum or H-drive: see the docs (Guide > Drive Types) for the motors to make here and
// the line to add to runPreAutonomous() in custom/src/user.cpp

inertial inertial_sensor = inertial(PORT7);
optical example_optical_sensor = optical(PORT8);
distance example_distance_sensor = distance(PORT9);
digital_out example_piston = digital_out(Brain.ThreeWirePort.A);

// Format is rotation(port, reversed)
// just set these to random ports if you don't use tracking wheels
rotation horizontal_tracker = rotation(PORT10, true);
rotation vertical_tracker = rotation(PORT11, true);

// Distance reset sensors
// Set these to random ports if you are not using distance resets
distance front_sensor = distance(PORT12);
distance left_sensor = distance(PORT13);
distance right_sensor = distance(PORT14);
distance back_sensor = distance(PORT15);

// game specific devices for high stakes
motor arm_motor1 = motor(PORT16, ratio18_1, true);
motor arm_motor2 = motor(PORT17, ratio18_1, false);
motor_group arm_motor = motor_group(arm_motor1, arm_motor2);
motor intake_motor = motor(PORT18, ratio18_1, true);
digital_out claw = digital_out(Brain.ThreeWirePort.B);
digital_out rush_arm = digital_out(Brain.ThreeWirePort.C);
optical optical_sensor = optical(PORT19);
distance intake_distance = distance(PORT20);
distance clamp_distance = distance(PORT21);
digital_out mogo_mech = digital_out(Brain.ThreeWirePort.D);

// Names the planner uses for the devices above
motor& intake = intake_motor;
motor_group& lift = arm_motor;
digital_out& clamp_piston = mogo_mech;
limit limit_switch = limit(Brain.ThreeWirePort.H);

// ============================================================================
// USER-CONFIGURABLE PARAMETERS (CHANGE BEFORE USING THIS TEMPLATE)
// ============================================================================

// Distance between the middles of the left and right wheels of the drive (in inches)
// (mecanum: plus the distance between the front and back wheels, see the docs: Guide > Drive Types)
double distance_between_wheels = 12.3;

// motor to wheel gear ratio * wheel diameter (in inches) * pi
// (X-drive: also * 0.707, see the docs: Guide > Drive Types)
double wheel_distance_in = (36.0 / 48.0) * 3.17 * M_PI;

// PID Constants for movement
// distance_* : Linear PID for straight driving
// turn_*     : PID for turning in place
// heading_correction_* : PID for heading correction during linear movement
double distance_kp = 1.1, distance_ki = 0.1, distance_kd = 7;
double turn_kp = 0.3, turn_ki = 0, turn_kd = 2.5;
double heading_correction_kp = 0.6, heading_correction_ki = 0, heading_correction_kd = 4;

// Enable or disable the use of tracking wheels
bool using_horizontal_tracker = false;  // Set to true if a horizontal tracking wheel is installed and used for odometry
bool using_vertical_tracker = false;   // Set to true if a vertical tracking wheel is installed and used for odometry

// IGNORE THESE IF YOU ARE NOT USING TRACKING WHEELS
// These comments are in the perspective of a top down view of the robot when the robot is facing vertical
// Vertical distance from the center of the bot to the horizontal tracking wheel (in inches, positive is when the wheel is behind the center)
double horizontal_tracker_dist_from_center = 2.71875;
// Horizontal distance from the center of the bot to the vertical tracking wheel (in inches, positive is when the wheel is to the right of the center)
double vertical_tracker_dist_from_center = -0.03125;
double horizontal_tracker_diameter = 1.975; // Diameter of the horizontal tracker wheel (in inches)
double vertical_tracker_diameter = 1.975; // Diameter of the vertical tracker wheel (in inches)

// Distance Reset setup
// If you are not using all four distance sensors, just set the unused ones to 0
// If you are not using distance resets these values will be ignored
// Add your sensor offsets here (where the sensor's face is, relative to the robot's center)
// If a sensor is dead-center but 6.5" forward relative to the robot's center:
// double front_sensor_offsetX = 0.0;
// double front_sensor_offsetY = 6.5;
// For the X offset, a negative value indicates that the sensor is located on the left side of the robot, while a positive value indicates that it is on the right side.

double front_sensor_offsetX = 0.0;
double front_sensor_offsetY = 0.0;

double left_sensor_offsetX = 0.0;
double left_sensor_offsetY = 0.0;

double right_sensor_offsetX = 0.0;
double right_sensor_offsetY = 0.0;

double back_sensor_offsetX = 0.0;
double back_sensor_offsetY = 0.0;

// ============================================================================
// ADVANCED TUNING (OPTIONAL)
// ============================================================================

bool heading_correction = true; // Use heading correction when the bot is stationary

// Set to true for more accuracy and smoothness, false for more speed
bool dir_change_start = true;   // Less accel/decel due to expecting direction change at start of movement
bool dir_change_end = true;     // Less accel/decel due to expecting direction change at end of movement

double min_output = 10; // Minimum output voltage to motors while chaining movements

// Maximum allowed change in voltage output per 10 msec during movement
double max_slew_accel_fwd = 24;
double max_slew_decel_fwd = 24;
double max_slew_accel_rev = 24;
double max_slew_decel_rev = 24;

// Prevents too much slipping during boomerang movements
// Decrease if there is too much drifting and inconsistency during boomerang
// Increase for more speed during boomerang
double chase_power = 2;

// ============================================================================
// NEWER SETTINGS (OPTIONAL)
// Every setting here works at its default. Change one only when you use the feature it's for.
// These also have defaults in the core files, so custom folders without them still build.
// ============================================================================

// Multiplies the IMU heading. Many V5 IMUs read a little off over full turns (e.g. 357 for 360).
// Find yours with measureImuScale(), 1.0 = no correction
double imu_scale = 1.0;

// End a motion early once the robot has been stuck (not moving or turning) for this long, in msec.
// Saves time if the robot gets caught on something. 0 = off.
// Leave it off for moves meant to push into something until they time out. 350 or more avoids false exits.
double stall_exit_msec = 0;

// Distance resets: skip readings where the beam hits the wall at a steeper angle than this (degrees).
// The sensor's beam is a cone about 12 degrees wide on each side, so steep readings get less exact
double distance_reset_max_angle = 30;
// Distance resets: skip readings that would move the position more than this (inches, 0 = off).
// 6-10 helps ignore other robots and game elements in front of the wall
double distance_reset_max_jump = 0;
// Distance resets: skip readings that hit the wall this close to a corner (inches, 0 = off).
// For Override, about 18 keeps the corner loaders out of the readings
double distance_reset_corner_margin = 0;

// MCL (see startMcl() in custom/src/user.cpp): particle count (more = smoother but slower, up to 1000),
// longest distance reading it trusts (inches), and how far behind the distance sensor readings are (msec).
// If the position lags while driving toward or away from a wall, adjust the delay.
// The selector screen shows how long each MCL update takes; lower the particle count if it's more than a few msec
int mcl_particles = 200;
double mcl_max_range = 60;
double distance_sensor_delay_msec = 40;

// Multiplies every distance sensor reading (resets and MCL). V5 distance sensors often read 1-3% long.
// To measure yours: put the robot a tape-measured distance from a wall (2-4 ft), then use
// (measured distance) / (what the sensor reads). 1.0 = no correction
double distance_sensor_scale = 1.0;

// Motion profiles and path following (driveProfiled, turnProfiled, followPath, followPathRamsete).
// These use a model of your drive: drive_kS = volts to start moving, drive_kV = volts per in/s,
// drive_kA = volts per in/s^2. Leave kV and kA at 0 to estimate them from drive_motor_rpm and
// wheel_distance_in, or measure all three with measureDriveFeedforward()
double drive_kS = 0.5;
double drive_kV = 0;
double drive_kA = 0;
double drive_motor_rpm = 600;          // Drive motor cartridge: 600 (blue), 200 (green), 100 (red)
double profile_max_speed = 0;          // Top speed (in/s, 0 = 80% of the drive's top speed)
double profile_max_accel = 100;        // Speed up / slow down rate (in/s^2): lower if the wheels slip
double profile_turn_speed = 360;       // turnProfiled top speed (degrees/s)
double profile_turn_accel = 1200;      // turnProfiled acceleration (degrees/s^2)
double path_lookahead = 12;            // Pure pursuit lookahead (inches): bigger = smoother, smaller = tighter
double path_max_lateral_accel = 120;   // Slows down in curves so the robot doesn't slide (in/s^2)

// Driver control feel, used by driverTank(), driverArcade() and driverHolonomic()
double driver_curve = 0;     // 0 = linear, higher = finer control at low stick values (2-6 is typical)
double driver_deadband = 3;  // Stick values below this (percent) count as zero

// X-drives, mecanum drives and H-drives (see the docs: Guide > Drive Types): how far the robot moves
// sideways per revolution of a strafing motor (inches). 0 = the same as wheel_distance_in, right for an X-drive
double strafe_distance_in = 0;

// ============================================================================
// DO NOT CHANGE ANYTHING BELOW
// ============================================================================

// VEXcode generated functions
// define variable for remote controller enable/disable
bool RemoteControlCodeEnabled = true;

/**
 * Used to initialize code/tasks/devices added using tools in VEXcode Pro.
 *
 * This should be called at the start of your int main function.
 */
void vexcodeInit(void) {
  // nothing to initialize
}
`,

      "custom/include/robot-config.h": `// robot-config.h - Devices and settings for RW-Template (custom/include/robot-config.h)
#pragma once
using namespace vex;

// Format: extern device deviceName;

extern brain Brain;

// VEXcode devices
extern controller controller_1;
extern motor left_chassis1;
extern motor left_chassis2;
extern motor left_chassis3;
extern motor_group left_chassis;
extern motor right_chassis1;
extern motor right_chassis2;
extern motor right_chassis3;
extern motor_group right_chassis;
extern inertial inertial_sensor;
extern optical example_optical_sensor;
extern distance example_distance_sensor;
extern digital_out example_piston;
extern rotation horizontal_tracker;
extern rotation vertical_tracker;
extern distance front_sensor;
extern distance left_sensor;
extern distance right_sensor;
extern distance back_sensor;

extern motor arm_motor1;
extern motor arm_motor2;
extern motor_group arm_motor;
extern motor intake_motor;
extern digital_out claw;
extern digital_out rush_arm;
extern optical optical_sensor;
extern distance intake_distance;
extern distance clamp_distance;
extern digital_out mogo_mech;

// Names the planner uses for the devices above
extern motor& intake;
extern motor_group& lift;
extern digital_out& clamp_piston;
extern limit limit_switch;

// USER-CONFIGURABLE PARAMETERS (CHANGE BEFORE USING THIS TEMPLATE)
extern double distance_between_wheels;
extern double wheel_distance_in;
extern double distance_kp, distance_ki, distance_kd;
extern double turn_kp, turn_ki, turn_kd;
extern double heading_correction_kp, heading_correction_ki, heading_correction_kd;

extern bool using_horizontal_tracker;
extern bool using_vertical_tracker;
extern double horizontal_tracker_dist_from_center;
extern double vertical_tracker_dist_from_center;
extern double horizontal_tracker_diameter;
extern double vertical_tracker_diameter;

//Distance Reset Setup
extern double front_sensor_offsetX;
extern double front_sensor_offsetY;
extern double left_sensor_offsetX;
extern double left_sensor_offsetY;
extern double right_sensor_offsetX;
extern double right_sensor_offsetY;
extern double back_sensor_offsetX;
extern double back_sensor_offsetY;

// Advanced Tuning Parameters
extern bool heading_correction;
extern bool dir_change_start;
extern bool dir_change_end;
extern double min_output;
extern double max_slew_accel_fwd;
extern double max_slew_decel_fwd;
extern double max_slew_accel_rev;
extern double max_slew_decel_rev;
extern double chase_power;

// Newer Settings
extern double imu_scale;
extern double stall_exit_msec;
extern double distance_reset_max_angle;
extern double distance_reset_max_jump;
extern double distance_reset_corner_margin;
extern int mcl_particles;
extern double mcl_max_range;
extern double distance_sensor_delay_msec;
extern double distance_sensor_scale;
extern double drive_kS, drive_kV, drive_kA, drive_motor_rpm;
extern double profile_max_speed, profile_max_accel, profile_turn_speed, profile_turn_accel;
extern double path_lookahead, path_max_lateral_accel;
extern double driver_curve;
extern double driver_deadband;

/**
 * Used to initialize code/tasks/devices added using tools in VEXcode Pro.
 *
 * This should be called at the start of your int main function.
 */
void vexcodeInit(void);
`,

      "README.md": `# Building this project (RW-Template)

These are your robot's own source files. RW-Template supplies the rest.

1. Download [RW-Template](https://github.com/richardbwang/RW-Template) 4.1 or newer and open it in VS Code with the VEX extension.
2. Copy \`src\` and \`custom\` from this folder over the project's folders.
3. Set your ports and dimensions in \`custom/src/robot-config.cpp\`.
4. Build and download from the VEX extension.

Routines are in \`src/autons.cpp\` and are added to the selector in \`custom/src/user.cpp\`.
\`custom\` is based on RW-Template (MIT License, Copyright (c) 2025 Richard Wang).
`,
    },
    jar_template: {
      "src/autons.cpp": `// autons.cpp - Autonomous routines (JAR-Template)
#include "vex.h"

using namespace vex;

void red_rush_auton() {
    chassis.set_coordinates(-60, -60, 0);
    intake.spin(fwd, 12, volt);

    chassis.drive_to_point(-24, -24);
    clamp_piston.set(true);
    wait(200, msec);

    chassis.drive_to_pose(0, 48, 90);
    chassis.turn_to_angle(180);
    chassis.drive_distance(24);
}

void blue_solo_awp() {
    chassis.set_coordinates(60, -60, 0);
    intake.spin(fwd, 12, volt);
    chassis.drive_to_point(24, -24);
    clamp_piston.set(true);
    chassis.turn_to_angle(270);
}

void skills_auton() {
    chassis.set_coordinates(-60, 0, 90);
    intake.spin(fwd, 12, volt);
    chassis.drive_distance(24);
    clamp_piston.set(true);
    chassis.left_swing_to_angle(0);
}
`,

      "src/main.cpp": `// main.cpp - Competition callbacks
#include "vex.h"

using namespace vex;

// Routines in src/autons.cpp
extern void red_rush_auton();
extern void blue_solo_awp();
extern void skills_auton();

competition Competition;

void pre_auton() {
    vexcodeInit();
    odom_constants();

    // Keep the robot still while the inertial sensor calibrates
    chassis.Gyro.calibrate();
    while (chassis.Gyro.isCalibrating()) {
        wait(20, msec);
    }
}

void autonomous(void) {
    red_rush_auton();
}

void usercontrol(void) {
    bool clamped = false, wasPressed = false;
    while (true) {
        chassis.control_arcade();

        if (Controller1.ButtonR1.pressing()) intake.spin(fwd, 12, volt);
        else if (Controller1.ButtonR2.pressing()) intake.spin(reverse, 12, volt);
        else intake.stop();

        bool pressed = Controller1.ButtonL1.pressing();
        if (pressed && !wasPressed) {
            clamped = !clamped;
            clamp_piston.set(clamped);
        }
        wasPressed = pressed;

        wait(20, msec);
    }
}

int main() {
    Competition.autonomous(autonomous);
    Competition.drivercontrol(usercontrol);
    pre_auton();
    while (true) {
        wait(100, msec);
    }
}
`,

      "src/robot-config.cpp": `// robot-config.cpp - Ports, drivetrain dimensions and PID constants
#include "vex.h"

using namespace vex;

brain Brain;
controller Controller1(primary);

// Drivetrain motors: port, gear cartridge, reversed.
// Set "reversed" so that a positive voltage drives the robot forward.
motor Left1(PORT1, ratio6_1, false);
motor Left2(PORT2, ratio6_1, false);
motor Left3(PORT3, ratio6_1, false);
motor Right1(PORT11, ratio6_1, true);
motor Right2(PORT12, ratio6_1, true);
motor Right3(PORT13, ratio6_1, true);

// Mechanisms
motor intake(PORT7, ratio6_1, false);
motor lift(PORT8, ratio18_1, false);
digital_out clamp_piston(Brain.ThreeWirePort.A);
limit limit_switch(Brain.ThreeWirePort.D);

Drive chassis(
    ZERO_TRACKER_ODOM, // odometry from the drive motors and inertial sensor
    motor_group(Left1, Left2, Left3),
    motor_group(Right1, Right2, Right3),
    PORT10, // inertial sensor port
    3.25, // wheel diameter (in)
    1.0, // motor gear teeth / wheel gear teeth
    360, // what the inertial sensor reads after one full turn
    // Holonomic drives only: LF, RF, LB, RB
    PORT1, -PORT2, PORT3, -PORT4,
    // Forward tracker: port, diameter (in), distance from center (in).
    // With ZERO_TRACKER_ODOM only the distance is used: half the track width.
    3, 2.75, 6.0,
    // Sideways tracker: port, diameter (in), distance from center (in)
    1, -2.75, 5.5
);

void default_constants() {
    // Max voltage, kP, kI, kD, error where I starts
    chassis.set_drive_constants(10, 1.5, 0, 10, 0);
    chassis.set_heading_constants(6, .4, 0, 1, 0);
    chassis.set_turn_constants(12, .4, .03, 3, 15);
    chassis.set_swing_constants(12, .3, .001, 2, 15);

    // Settle error, settle time (ms), timeout (ms)
    chassis.set_drive_exit_conditions(1.5, 300, 5000);
    chassis.set_turn_exit_conditions(1, 300, 3000);
    chassis.set_swing_exit_conditions(1, 300, 3000);
}

// Used by drive_to_point and drive_to_pose
void odom_constants() {
    default_constants();
    chassis.heading_max_voltage = 10;
    chassis.drive_max_voltage = 8;
    chassis.drive_settle_error = 3;
    chassis.boomerang_lead = .5;
    chassis.boomerang_setback = 0;
    chassis.drive_min_voltage = 0;
}

void vexcodeInit(void) {}
`,

      "include/robot-config.h": `// robot-config.h - Devices for JAR-Template
#pragma once
using namespace vex;

extern brain Brain;
extern controller Controller1;

// Mechanisms (JAR-Template defines its own clamp(), so the piston can't be called "clamp")
extern motor intake;
extern motor lift;
extern digital_out clamp_piston;
extern limit limit_switch;

void vexcodeInit(void);
`,

      "include/autons.h": `// autons.h - Shared declarations for JAR-Template
#pragma once
#include "JAR-Template/drive.h"

class Drive;

extern Drive chassis;

void default_constants();
void odom_constants();
`,

      "README.md": `# Building this project (JAR-Template)

These are your robot's own source files. JAR-Template supplies the rest.

1. Download [JAR-Template](https://github.com/JacksonAreaRobotics/JAR-Template) 1.2 and open it in VS Code with the VEX extension.
2. Copy \`src\` and \`include\` from this folder over the project's folders.
3. Set your ports, motor directions and dimensions in \`src/robot-config.cpp\`.
4. Build and download from the VEX extension.
`,
    },
  };
})(typeof window !== "undefined" ? window : globalThis);
